---
title: 评测落地实战：用 LangSmith 和 RAGAS 跑通售后 RAG 的评测闭环
description: 上一篇手写了 tracer、规则扫描和评测 runner，讲清了闭环的原理。这篇把它们换成 LangSmith 和 RAGAS：trace 怎么挂版本号，bad case 怎么从 trace 进数据集，RAGAS 各指标分别诊断链路的哪一段，一次重建索引怎么跑实验、过门禁，faithfulness 为什么满分也会答错。只给核心伪代码。
date: 2026-12-07T10:07:45+08:00
tags: [LLM, RAG, 工程实践]
draft: false
---

## 从手写到工具：什么能扔，什么扔不掉

[上一篇](/posts/llm-eval-observability/)用几段零依赖的 Python 走了一遍评测闭环：`tracer.py` 记录每一步的输入输出，`flag.py` 用规则扫出可疑回答，`run_eval.py` 跑评测集，`agree.py` 拿人工标注校准 judge。写这些代码是为了看清原理，真到生产，没人愿意自己维护 trace 存储和标注界面。

这篇还是那家工业设备公司的售后客服，还是那个 A300 滤芯的事故：客户问滤芯多久换，系统按旧手册答了 500 小时，新手册早改成了 250 小时。区别是这次换成两个现成的工具：

- **LangSmith** 当平台：trace、数据集、实验对比、线上评估、标注队列都在它上面。
- **RAGAS** 当指标库：它提供一组专门针对 RAG 的打分器，比如 faithfulness 和 context recall，接到 LangSmith 的实验里当评估器用。

先交代三件事：

1. 这家公司的对话在上报前做了脱敏（手机号、设备序列号、客户名），法务允许用 SaaS。如果你的数据不能出内网，文末有一节讲怎么映射到 Langfuse。
2. 文中的代码都是**伪代码**，保留了真实的函数名和关键参数，方便你去官方文档查对应接口，但省掉了 import、鉴权和错误处理。API 以 2026 年 12 月的文档为准（langsmith 0.16、ragas 0.4），这两个库改得很勤，动手前请对照最新文档。
3. 文中的数字都是示例，量级贴近真实项目。

![上一篇手写组件与 LangSmith、RAGAS 概念的对照：tracer 对应 traceable 加 metadata，点踩转人工对应 feedback，规则扫描对应线上评估器，cases.jsonl 对应 dataset，run_eval 对应 evaluate 实验，judge 对应 RAGAS 指标，agree.py 对应标注队列加自己算 TNR](/images/langsmith-ragas-in-practice/mapping.svg)

*图：左边是上一篇手写的东西，右边是它在工具里的名字。最后一行是橙色的：工具能帮你收集人工标注，但「judge 能不能信」这个判断，还得你自己算。*

工具替你接走的是**存储、界面和调度**：trace 存哪、怎么按条件筛、标注界面长什么样、实验结果怎么并排对比。接不走的是**判断**：哪条 bad case 值得进集，备注怎么写、怎么归类，judge 的阈值定在哪。上一篇花了大量篇幅讲的那些，换了工具也一样要做。

## 第一步：接入 trace，把版本号和反馈挂上去

### 给每一步打上 trace

LangSmith 不要求你用 LangChain。普通的 Python 函数加一个 `@traceable` 装饰器，调用时就会自动形成一棵 trace 树：外层函数是父节点，里面调用的被装饰函数是子节点。

```python
# 伪代码：给售后 RAG 的每一步挂上 trace
@traceable(run_type="retriever", name="retrieve")
def retrieve(query, device):
    return vector_search(query, filter={"model": device.model})

@traceable(run_type="llm", name="generate")
def generate(query, docs):
    return llm.chat(build_prompt(query, docs))

@traceable(run_type="chain", name="answer",
           metadata={"prompt_version": "cs-v7", "index_version": "idx-2026-11"})
def answer(query, device):
    docs = retrieve(rewrite(query), device)
    return generate(query, docs), docs
```

`run_type` 决定了这一步在界面上怎么展示：`retriever` 会把返回的文档逐条列出来，`llm` 会显示提示词和 token 数。上一篇说过，归因时最常用的就是检索这一步的输出，所以 `retrieve` 一定要单独成一个节点，不要和生成揉在一起。

**版本号一定要挂**。上面在 `metadata` 里写死了提示词版本和索引版本，每条 trace 都会带上。后面做灰度对比、按版本切开看线上指标，全靠这两个字段。设备型号、出厂日期这类每次请求都不一样的信息，可以在调用时通过 `langsmith_extra={"metadata": {...}}` 追加。

开启 trace 只需要两个环境变量：`LANGSMITH_TRACING=true` 和 `LANGSMITH_API_KEY`。新版文档还引入了「agent」的概念，用 `LANGSMITH_AGENT_ID` 指定 trace 写到哪个应用下；老的 `LANGSMITH_PROJECT` 也还能用，但两者不要同时设置。

### 点踩和转人工，写成 feedback

上一篇说过，点踩是最弱的信号，转人工、重复提问更可靠。在 LangSmith 里，这些信号统一叫 **feedback**，挂在对应的 trace 上：

```python
# 伪代码：前端拿到回答时一并拿到 run_id，用户的行为回传后写成 feedback
def on_thumbs_down(run_id, comment):
    client.create_feedback(run_id=run_id, key="user_thumbs", score=0, comment=comment)

def on_handoff(run_id):                       # 用户点了「转人工」
    client.create_feedback(run_id=run_id, key="handoff", score=1)

def on_repeat_question(run_id):               # 5 分钟内换个说法又问了一遍
    client.create_feedback(run_id=run_id, key="repeat", score=1)
```

关键在于**回答接口要把 run_id 返回给前端**，否则用户的行为和 trace 对不上。做完这一步，你就能在界面上按「`handoff = 1` 且 `prompt_version = cs-v7`」筛出所有转人工的对话，直接点进去看每一步的输入输出。上一篇的 `flag.py` 里那些靠 JSON 文件拼出来的查询，到这里变成了筛选条件。

## 第二步：从 trace 到数据集

### bad case 进集：先看，再进

LangSmith 的 **dataset** 就是上一篇的 `cases.jsonl`：每条 example 由 `inputs`（问题、设备信息）和 `outputs`（参考答案、必须包含的要点、应该命中的文档）组成。

在界面上可以把筛出来的 trace 直接「Add to Dataset」，但别养成一键全加的习惯。上一篇说的「先写备注、再归类、再挑进集」这个顺序不能省。这家公司的做法是每周跑一次：

```python
# 伪代码：每周把上周转人工的对话拉出来，人工看过之后再进集
runs = client.runs.query(project=售后客服, is_root=True,
                         filter="feedback handoff = 1", start_time=上周一)
annotation_queue.add(runs)            # 推进标注队列，售后工程师逐条看、写备注

for item in annotation_queue.done():  # 标注完成的
    if item.decision == "进集":
        client.create_examples(dataset="after-sales-regression", examples=[{
            "inputs":  {"question": item.question, "device": item.device},
            "outputs": {"reference": item.reference_answer,
                        "must_include": item.must_include,          # 如 ["250 小时"]
                        "doc_ids": item.correct_doc_ids},           # 如 ["A300-v3.0#p40"]
            "split": item.split,                                    # regression / edge
            "metadata": {"category": item.category, "severity": item.severity},
        }])
```

两个字段值得多说一句：

- **参考答案 `reference`**。RAGAS 里不少指标需要它，比如 context recall 和 factual correctness，下一节细说。参考答案要由售后工程师写，不能让模型生成。
- **正确文档 `doc_ids`**。这是很多人会漏掉的字段。有了它，「检索有没有找到正确的手册页」就能用 ID 比对来判，不用请 LLM，确定又免费。上一篇的原则在这里同样适用：能用规则判的，不交给 judge。

### 用 split 和版本管住数据集

数据集用 **split** 分成两组：

- `regression`：修复过的 bad case 和核心场景。每条都必须过，是发布门禁。
- `edge`：处于边界上的用例，比如问法含糊的、跨型号的。允许不稳定，只报告、不阻断。

数据集的每次增删改都会自动生成一个带时间戳的版本。发布前给当时的版本打个 tag（比如 `release-cs-v9`），之后用这个 tag 取数据，就能保证「这次实验和上次实验用的是同一批用例」。上一篇说评测集「只增不乱删」，版本 tag 就是这条纪律的落地：哪天有人改坏了一条用例，至少能找回来。

### 新产品线没有流量时：合成测试集

有一种情况真实 bad case 帮不上忙：新款 B500 的手册刚入库，还没有一个用户问过。这时可以用 RAGAS 的 `TestsetGenerator` 从手册里自动生成问答对，作为冷启动的第一批用例：

```python
# 伪代码：从 B500 手册生成候选用例，人工筛过才进集
generator = TestsetGenerator(llm=强模型, embedding_model=向量模型)
candidates = generator.generate_with_langchain_docs(b500_manual_chunks, testset_size=60)
kept = 售后工程师筛选(candidates)                # 60 条里留下了 25 条
create_examples(dataset="after-sales-regression", examples=kept,
                metadata={"source": "synthetic"})
```

这一步务必要人工筛。生成出来的问题有两个通病：一是太书面，「请问 B500 型号设备液压油的推荐更换周期是多少」，真实用户问的是「b500 油多久换 要停机吗」；二是参考答案偶尔会把两个章节的内容拼错。所以每条都打上 `source=synthetic` 的标记，等真实流量来了，逐步用真实 bad case 替换掉它们。

## 第三步：RAGAS 指标，各管链路的哪一段

### 一张图看懂指标在诊断什么

RAGAS 的指标名字很像，容易混。理解它们最好的办法是看每个指标拿链路上的**哪两样东西做比较**：

![RAGAS 指标与 RAG 链路的对应关系：AnswerRelevancy 比较问题和回答；Faithfulness 比较检索结果和回答；ContextRecall 和 ContextPrecision 比较检索结果和参考答案；FactualCorrectness 比较回答和参考答案；底部是 A300 事故的打分](/images/langsmith-ragas-in-practice/metrics-map.svg)

*图：橙色的 Faithfulness 和顶部的 AnswerRelevancy 不需要参考答案，可以用在线上；需要参考答案的指标只能离线跑。*

| 指标 | 它问的问题 | 需要参考答案 | 线上可用 |
| --- | --- | --- | --- |
| `ContextRecall` | 参考答案里的每个事实，检索结果里找得到吗 | 需要 | 否 |
| `ContextPrecision` | 检索结果里有用的段落是不是排在前面 | 需要 | 否 |
| `Faithfulness` | 回答里的每个陈述，检索结果能支撑吗 | 不需要 | 是 |
| `FactualCorrectness` | 回答和参考答案在事实上一致吗 | 需要 | 否 |
| `AnswerRelevancy` | 回答是不是针对这个问题 | 不需要 | 是 |
| `NoiseSensitivity` | 检索结果里混进无关段落时，回答会不会被带偏 | 需要 | 否 |

还有一组不调用 LLM 的变体，比如 `IDBasedContextRecall`：直接比对检索到的文档 ID 和标注的正确文档 ID。上一节要求数据集里记 `doc_ids`，就是为了用它。

### faithfulness 满分，答案照样是错的

把 A300 事故那条对话拿来打分（数字为示例）：

| 指标 | 分数 | 说明 |
| --- | --- | --- |
| ContextRecall | 0.0 | 参考答案说「250 小时（v3.0 手册）」，检索只召回了 v2.1 |
| Faithfulness | 1.0 | 回答「每 500 小时更换」，v2.1 手册里确实这么写 |
| FactualCorrectness | 0.0 | 和参考答案对不上 |

**faithfulness 满分，回答是错的。** 这是第一次用 RAGAS 的人最容易误解的地方。faithfulness 只回答一个问题：模型有没有编造检索结果里没有的东西。它不管检索结果本身对不对。这次事故里模型很「忠实」，它忠实地复述了一份过期的手册。

反过来，这也正好说明了为什么要几个指标一起看：组合起来，它们就是上一篇「沿着 trace 找第一个出错的环节」的自动化版本。

| 组合 | 第一个出错的环节 |
| --- | --- |
| ContextRecall 低，Faithfulness 高 | 检索：没找到对的文档，模型照着错的答 |
| ContextRecall 高，Faithfulness 低 | 生成：文档找对了，模型自己编了或者混了 |
| 两者都高，FactualCorrectness 低 | 参考答案或文档切块有问题，回去人工看 |
| ContextPrecision 低，其余尚可 | 召回噪声多，暂时没出错，但换个问法就可能被带偏 |

### RAGAS 0.4 的写法

RAGAS 从 0.4 开始，指标都变成了独立的打分器，放在 `ragas.metrics.collections` 下面：

```python
# 伪代码：每个指标是一个打分器，构造时传入 judge 模型
judge_llm = llm_factory("比被测系统强一档的模型", client=模型客户端)

faith = Faithfulness(llm=judge_llm)
r = faith.score(user_input=问题, response=回答, retrieved_contexts=检索到的段落)
r.value    # 0~1：回答里能被检索结果支撑的陈述占比

recall = ContextRecall(llm=judge_llm)
r = recall.score(user_input=问题, retrieved_contexts=检索到的段落, reference=参考答案)
```

网上大量教程还是 0.1、0.2 时代的写法：先把数据装进 `EvaluationDataset`，再调用 `evaluate(dataset, metrics=[faithfulness, ...])`。这条路径在 0.4 里已经标记为弃用，文档写明会在 1.0 移除。照着老教程抄，会看到一堆弃用警告。

faithfulness 的内部过程值得知道：先让 LLM 把回答拆成一条条陈述，再让 LLM 逐条判断能否从检索结果中推出，最后算比例。**它本身就是一个 LLM-as-judge**，上一篇说的「没和人工对齐过的 judge 不能信」，对它一样成立。第五步专门讲怎么校准。

## 第四步：跑一次实验，看清改动修好了什么、弄坏了什么

### 这次的改动

A300 事故之后，团队做了两件事：重建索引（`idx-2026-12`），把 v3.0 手册入库，并给每个切块打上「适用出厂日期」的标签；修改提示词（`cs-v9`），检索时按设备出厂日期选择手册版本。上一篇里那个「一刀切只用最新版手册」的 `cs-v8` 已经被回归集挡下了，这次换了正确的做法，要用实验来证明它确实正确。

![一次改动的实验流程：打过 tag 的数据集喂给候选版本，经过规则、文档 ID 比对、RAGAS 两个指标四类评估器，每条跑 3 次，形成实验；再与基线实验逐条对比修好和弄坏的用例，通过门禁后进入 5% 灰度](/images/langsmith-ragas-in-practice/experiment-flow.svg)

*图：平均分只是参考，逐条对比里的「弄坏了几条」才是发布决策的依据。*

### 把被测系统和评估器接起来

LangSmith 的 `evaluate()` 需要两样东西：一个**被测函数**（target），输入是数据集里的 `inputs`，输出随你定义；一组**评估器**，按参数名取用 `inputs`、`outputs`、`reference_outputs`，返回布尔值或分数。

```python
# 伪代码：被测系统包成 target
def target(inputs):
    text, docs = answer_v9(inputs["question"], inputs["device"])
    return {"answer": text, "contexts": [d.text for d in docs], "doc_ids": [d.id for d in docs]}

# 第一层：规则，零成本
def must_include(outputs, reference_outputs):
    return all(k in outputs["answer"] for k in reference_outputs["must_include"])

# 第二层：文档 ID 比对，不调用 LLM
def doc_recall(outputs, reference_outputs):
    want = set(reference_outputs["doc_ids"])
    return len(want & set(outputs["doc_ids"])) / len(want)

# 第三层：RAGAS 指标，自己包成 LangSmith 评估器
def faithfulness(inputs, outputs):
    r = Faithfulness(llm=judge_llm).score(user_input=inputs["question"],
            response=outputs["answer"], retrieved_contexts=outputs["contexts"])
    return {"key": "faithfulness", "score": r.value}

def factual_correctness(outputs, reference_outputs): ...   # 同上，传入 reference

client.evaluate(target,
    data=client.list_examples(dataset_name="after-sales-regression", as_of="release-cs-v9"),
    evaluators=[must_include, doc_recall, faithfulness, factual_correctness],
    experiment_prefix="cs-v9-idx-12",
    num_repetitions=3)
```

有两点需要注意：

- **RAGAS 指标要自己包一层**。RAGAS 官方的 LangSmith 集成目前只是追踪 RAGAS 自己发出的 LLM 调用，「直接把 RAGAS 指标当 LangSmith 评估器用」在文档里还标着即将推出。好在包装只要几行：调用 `score()`，返回 `value`。
- **`num_repetitions=3`**。上一篇说过 LLM 的输出不确定，每条用例跑 3 次。LangSmith 会把三次结果放在一起展示，「3 次过 2 次」的用例一眼就能看到。

### 读实验结果：平均分涨了，还有两条被弄坏了

基线实验（`cs-v7-idx-11`）在上线时就跑过，这次直接在界面上选中两个实验对比（数字为示例）：

| 指标 | 基线 cs-v7 | 候选 cs-v9 |
| --- | --- | --- |
| must_include 通过率 | 78% | 95% |
| doc_recall 均值 | 0.71 | 0.96 |
| faithfulness 均值 | 0.93 | 0.94 |
| factual_correctness 均值 | 0.68 | 0.87 |

看起来全面变好。但对比视图里按用例展开，`regression` 组有两条**从通过变成了失败**，都是保修类问题：「主板保修多久」。点进 trace 一看，新索引为了打出厂日期标签，把切块调小了，保修条款被切成两半，「核心部件」的定义和「24 个月」落在了两个切块里，只召回了后半块。

这就是逐条对比的价值：平均分涨了 19 个百分点，掩盖了两条 S1 级别的回归。faithfulness 几乎没变，也印证了上一节的结论：这次的问题和修复都在检索段，生成段一直是好的。

把保修章节的切块策略改回按条款切，重跑实验，两条恢复通过，才进入下一步。

### 把门禁写进 CI

只要 PR 改了提示词、检索配置或切块策略，就自动跑一遍：

```python
# 伪代码：发布门禁，按 split 分别设门槛
results = client.evaluate(target, data=回归集, evaluators=..., num_repetitions=3)

block_if(any(用例 3 次中有 1 次失败 for 用例 in results.split("regression")
             if 评估器 in ["must_include", "doc_recall"]))
block_if(any(用例失败 for 用例 in results if 用例.severity == "S1"))
block_if(faithfulness 通过率(results, 阈值=校准得到的值) < 基线 - 2%)
report_only(results.split("edge"))          # 边界用例只报告，不阻断
```

规则和 ID 比对是确定的，要求 3 次全过；faithfulness 是 judge，有波动，所以只和基线比，允许 2 个百分点的误差。如果团队习惯 pytest，LangSmith 也提供了 pytest 插件（`@pytest.mark.langsmith`），每条用例写成一个测试，结果同步到 LangSmith，适合规则断言占大头的场景。

算一下成本：200 条用例 × 3 次，被测系统调用 600 次；faithfulness 和 factual correctness 内部各要调用 judge 模型两三次（先拆陈述，再逐条判断），合计约 3000 次模型调用。所以 CI 里只跑 `regression` 组，全量评测放到每晚跑。

## 第五步：校准，faithfulness 也是一个 judge

### 连续分数，二元门禁

faithfulness 给出的是 0 到 1 的连续分数，门禁需要的是「过」或「不过」，所以必须定一个阈值。**这个阈值不能拍脑袋定成 0.7，要用人工标注来定。**

上一篇已经让售后工程师标了 100 条（80 条好、20 条坏），这次把它们导进 LangSmith 的标注队列，用 faithfulness 再判一遍，把阈值从低到高扫一遍：

```python
# 伪代码：拿人工标注给 faithfulness 定阈值
labeled = 标注队列导出()                                  # 100 条：{run_id, 人工判断 好/坏}
scores = {x.id: Faithfulness(llm=judge_llm).score(...).value for x in labeled}

for t in [0.5, 0.6, 0.7, 0.8, 0.9, 1.0]:
    judge = {id: s >= t for id, s in scores.items()}
    print(t, agreement(human, judge))                     # 上一篇的 agree.py，盯 TNR
```

结果（数字为示例）：

| 阈值 | 一致率 | TPR（好答案判好） | TNR（坏答案判坏） |
| --- | --- | --- | --- |
| 0.5 | 0.88 | 0.99 | 0.45 |
| 0.8 | 0.89 | 0.94 | 0.70 |
| 1.0 | 0.78 | 0.75 | 0.90 |

阈值调到 1.0，TNR 能到 0.9，但每 4 个好答案就有 1 个被误判，门禁会天天报警，大家很快就不再理它。最后选了 0.8。

### 漏掉的那 6 条坏答案

阈值 0.8 时，20 条坏答案漏掉了 6 条。逐条看完，其中 5 条是同一类：**版本错误**。回答和检索到的文档完全一致，只是文档版本不对，faithfulness 按定义就该给满分。

这不是 faithfulness 的缺陷，而是它的定义决定了它看不到这类错误。处理方式是分工：

- 版本错误交给 `doc_recall`（文档 ID 比对）和上一篇那个写了版本规则的领域 judge；
- faithfulness 只负责它擅长的事，即抓模型编造，比如「手册里没提，模型自己补了一句『建议同时更换密封圈』」。

**RAGAS 的通用指标和你自己的领域 judge 是互补关系，不是替代关系。** 通用指标省去了写提示词的功夫，但它不知道你的业务里什么叫错。

### 中文场景要适配，适配完要重新校准

RAGAS 指标内置的提示词和 few-shot 示例是英文的。中文长句里一个逗号连着好几个事实，拆陈述时容易拆得太粗。RAGAS 提供了语言适配，可以把示例翻译成中文；加上 `adapt_instruction=True`，连指令本身也一起翻译。

但要记住：**换了提示词就是换了尺子。** 适配完要用那 100 条人工标注重新扫一遍阈值。同理，换 judge 模型也要重新校准，换模型前后的实验分数不能直接对比。

## 第六步：上线之后，线上评估器和标注队列

### 线上评估规则

线上没有参考答案，只能用不需要参考的指标。LangSmith 的**线上评估器**（Online Evaluators）在界面上配置，对新进来的 trace 按过滤条件和采样率自动打分。这家公司配了三条：

```text
# 伪代码：线上规则（实际在 LangSmith 界面配置，这里写成配置便于阅读）
规则 1  范围：全部根 run      采样 100%   评估器：规则（该拒答是否拒答、是否带引用、敏感词）
规则 2  范围：全部根 run      采样 5%     评估器：Faithfulness（阈值 0.8）
规则 3  条件：user_thumbs = 0 或 handoff = 1 或 规则 2 未通过
        动作：推入标注队列「售后周检」
```

每天 3000 次对话，5% 采样就是 150 条，每天的 judge 成本可控。注意线上评估器默认会延长被评估 trace 的保留期，存储费用会跟着涨，采样率别一上来就开很高。

### 标注队列，给售后工程师用的界面

规则 3 推进来的对话进入**标注队列**（Annotation Queue）。售后工程师打开队列逐条看，界面上能看到完整的 trace，每一步检索到了什么都在。标注时填三样：好还是坏、错误类别（沿用上一篇的分类）、要不要进集。

上一篇说过，标注界面好不好用比功能列表长不长重要。这里有一个小经验：**队列的评分项越少越好**。最早的版本设了七个评分项，工程师一周只标了 20 条；砍到三项之后，一周能标 80 条。

这样，闭环就在工具里转起来了：线上评估器和用户反馈发现可疑对话，标注队列交给人判断，判断完的进数据集，数据集守住下一次发布的门禁。

### 灰度：按版本切开看

`cs-v9` 上线时先放 5% 的流量。因为每条 trace 都带了 `prompt_version`，在 LangSmith 里按这个字段分组，就能把两组的转人工率、线上 faithfulness 通过率、点踩率放在一起比较。上一篇坚持「在 trace 里记版本号」，回报就在这里。

## 踩坑记录

**照着老教程写 RAGAS。** 搜到的大部分教程还是 `evaluate(dataset, metrics=[...])` 的写法，0.4 起这条路径已弃用。另外 RAGAS 的 GitHub 仓库已经从 `explodinggradients/ragas` 迁到了 `vibrantlabsai/ragas`，查 issue 时别找错地方。

**NaN 被悄悄平均掉。** judge 模型超时或者结构化输出解析失败时，RAGAS 会返回 NaN（用旧版 `evaluate()` 且设置了 `raise_exceptions=False` 时尤其常见）。算均值时 NaN 被跳过，分数反而虚高。正确的做法是把 NaN 计为失败，并单独统计 NaN 率：超过 5%，说明这次评测本身出了问题，结果不能用。

**judge 模型和 RAGAS 版本没锁定。** 模型供应商一更新接口，RAGAS 就可能报错，0.4.4 版本里有好几个修复就是为了兼容新模型。RAGAS 版本和 judge 模型版本都要锁定，升级时当作「换尺子」处理：重新校准，并重跑基线实验。

**没统计评测成本。** RAGAS 默认不统计 token，要传入 token 用量的解析函数才有数。建议从第一天起就记下每次实验的花费，否则某天账单来了才发现，每晚全量评测比线上流量还贵。

**脱敏放在了上报之后。** trace 里有手机号、设备序列号，一旦上传到 SaaS 就收不回来了。脱敏要在 SDK 上报之前完成，而不是事后在平台上删除。

## 数据不能出内网：换成 Langfuse

如果对话数据不能出内网，同样的流程可以搬到自托管的 Langfuse 上，概念基本一一对应：

| LangSmith | Langfuse |
| --- | --- |
| `@traceable` | `@observe` 装饰器，或 OpenTelemetry |
| feedback | score |
| dataset、split、版本 | dataset |
| `evaluate()` 实验 | dataset run / experiment |
| 线上评估器 | LLM-as-a-Judge 评估器 |
| 标注队列 | annotation queue |

RAGAS 那部分完全不用变，它只是一个指标库，在哪个平台上调用都一样。具体接口以 Langfuse 文档为准。

## 小结

- 工具接走的是存储、界面和调度；写备注、挑用例、定阈值这些判断，换了工具也还是人的活。
- trace 要挂提示词版本和索引版本；回答接口要返回 run_id，用户的点踩、转人工才能写成 feedback 挂回 trace 上。
- 数据集里除了参考答案，还要记「正确文档 ID」，检索对不对就能用 ID 比对来判，不必请 LLM。
- RAGAS 的指标要成组地看：faithfulness 只管「有没有编造」，不管「文档对不对」。A300 事故里它给了满分。
- 实验要逐条对比，平均分的提升会掩盖个别用例的回归。
- faithfulness 也是 judge，阈值要用人工标注来定，盯 TNR；它看不到的错误类型，交给 ID 比对和领域 judge。
- 线上只能用不需要参考答案的指标，按采样率打分，可疑对话推进标注队列，标完的进集，闭环才算转起来。

## 参考

- 上一篇：[LLM 应用上线之后：评测、Bad Case 与可观测性的闭环](/posts/llm-eval-observability/)
- LangSmith：[给代码加 trace](https://docs.langchain.com/langsmith/annotate-code)、[添加 metadata 和 tags](https://docs.langchain.com/langsmith/add-metadata-tags)、[记录用户反馈](https://docs.langchain.com/langsmith/attach-user-feedback)、[管理数据集](https://docs.langchain.com/langsmith/manage-datasets)、[评估 LLM 应用](https://docs.langchain.com/langsmith/evaluate-llm-application)、[重复运行](https://docs.langchain.com/langsmith/repetition)、[线上评估](https://docs.langchain.com/langsmith/online-evaluations)、[标注队列](https://docs.langchain.com/langsmith/annotation-queues)、[pytest 集成](https://docs.langchain.com/langsmith/pytest)
- RAGAS：[指标列表](https://docs.ragas.io/en/stable/concepts/metrics/available_metrics/)、[指标语言适配](https://docs.ragas.io/en/stable/howtos/customizations/metrics/metrics_language_adaptation/)、[生成 RAG 测试集](https://docs.ragas.io/en/stable/getstarted/rag_testset_generation/)、[LangSmith 集成](https://docs.ragas.io/en/stable/howtos/integrations/langsmith/)、[GitHub Releases](https://github.com/vibrantlabsai/ragas/releases)
- Es 等，[RAGAS: Automated Evaluation of Retrieval Augmented Generation](https://arxiv.org/abs/2309.15217)（2023）
- [Langfuse 文档](https://langfuse.com/docs)
