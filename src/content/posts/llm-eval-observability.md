---
title: LLM 应用上线之后：评测、Bad Case 与可观测性的闭环
description: 上一篇说 RAG 上线三个月「答对率从八成掉到六成」，这篇回答这个数是怎么来的。还是那家工业设备公司的售后客服，从一条投诉讲起：trace 里该记什么，bad case 从哪来、怎么归因，评测集怎么从 50 条起步，LLM-as-judge 怎么校准才敢信，离线回归和灰度各管什么。附几段零依赖、能跑的 Python。
date: 2026-12-07T08:34:36+08:00
tags: [LLM, RAG, 工程实践]
draft: false
---

## 那个「六成」是怎么来的

[上一篇](/posts/rag-to-agentic-rag/)开头写过：售后知识库问答上线三个月，答对率从八成掉到六成。这句话有个问题没交代：**这两个数是谁算出来的？**

实际情况通常是这样的（下面是一个典型的落地过程，数字都是示例，量级贴近真实项目）：

- 「八成」来自上线前的 Demo。三十个问题是开发自己出的，自己判对错，判完就没再跑过。
- 上线后两个多月，没人知道它答得怎么样。日志里只有一行 `question=... answer=...`，每天三千次对话，没人看。
- 第三个月，客服主管拿着一张截图找过来：客户问「A300 滤芯多久换」，系统答「500 小时」，客户照做，滤芯堵了，设备停机半天。新款 A300 的手册早就改成了 250 小时。
- 大家开始慌，临时拉了两个售后工程师，从最近的对话里抽了 200 条逐条判，对了 121 条——「六成」就是这么来的。

问题不在模型。这个系统缺了三样东西：**看得见**（每次回答经过了哪些步骤）、**判得准**（什么算答对，谁来判），以及**防得住**（修完这个问题，怎么确认没把别的弄坏）。这三样就是这篇要讲的：观测、bad case、评测。它们在生产里是一个闭环，拆开讲容易讲偏，所以下面按环上的顺序走一圈。

## 一张图看懂闭环

![评测闭环：观测、发现 bad case、归因分类、沉淀评测集，然后修复、离线回归、灰度、全量上线，再回到观测](/images/llm-eval-observability/loop.svg)

*图：上半圈是发现问题，下半圈是解决问题。橙色那格是很多团队跳过的一步：先把 bad case 写成用例，再动手修。*

刚接触的人常有两个误解：

1. **评测是上线前做一次的事**。其实它是发布门禁，每次改提示词、换模型、重建索引都要跑。上线前那次只是第一次。
2. **观测就是接个监控大盘**。传统 APM 看的是「请求有没有成功、快不快」。LLM 应用最常见的故障是请求成功、很快、答错了。HTTP 200，延迟 2 秒，内容是错的，大盘一片绿。

所以 LLM 应用的观测要往下多走一层：不只看请求，还要看请求里每一步的**输入和输出**。

## 第一步：观测，让每次回答都能被回放

### trace 和日志的区别

日志是一行一行的平铺文本。trace 是一棵树：一次用户请求是根节点，下面挂着每一步子操作（span），每个 span 有开始时间、耗时、输入、输出和父子关系。

拿那条「500 小时」的投诉来说，只有日志的时候，你能看到问题和答案，然后开始猜：模型幻觉了？检索错了？手册没更新？有了 trace，展开就是这样：

![一次客服请求的 trace 展开成 span 瀑布图：invoke_agent 下有查设备档案、查询改写、检索、精排、生成五个 span，检索 span 把旧版手册排在新版前面，标为第一个出错的环节](/images/llm-eval-observability/trace-anatomy.svg)

*图：设备档案查到了「2026 年出厂」，但改写后的检索词里没带上这个信息，两版手册的同一页几乎一样相似，旧版恰好排在前面。生成环节没做错。*

五分钟定位：**错在检索，不在模型**。如果只看最终答案，这个锅大概率会甩给模型，然后有人去换一个更贵的模型，问题照旧。

### trace 里该记什么

字段名不用自己发明。OpenTelemetry 有一套 GenAI 语义约定，规定了 LLM 调用、检索、工具调用这些 span 该叫什么、记哪些属性。它目前还处于 Development 状态，最近从主仓库迁到了独立的 `semantic-conventions-genai` 仓库，但主流观测平台都在向它靠拢，照着它起名能省掉以后的迁移成本。

一个客服 RAG 系统至少要记这些：

| span | 关键字段 | 为什么要记 |
| --- | --- | --- |
| 根 span `invoke_agent` | `gen_ai.conversation.id`、用户 id、**提示词版本**、**索引版本** | 出问题时第一件事是确认「这是哪个版本的系统答的」 |
| 检索 `retrieval` | `gen_ai.retrieval.query.text`、`gen_ai.retrieval.documents`（文档 id 和分数） | 检索错是最常见的错，不记文档 id 就没法归因 |
| 模型调用 `chat` | `gen_ai.request.model`、`gen_ai.usage.input_tokens` / `output_tokens`、`gen_ai.response.finish_reasons` | 成本、截断（`length`）、换模型前后对比 |
| 工具调用 `execute_tool` | `gen_ai.tool.name`、`gen_ai.tool.call.arguments`、`gen_ai.tool.call.result` | 参数填错是 Agent 的高发问题 |

加粗的两个版本号不在 OTel 约定里，是业务自己加的，但在生产里最常用。灰度期间同时跑着两个版本，没有版本号，所有指标都是混在一起的。

### 一个零依赖的最小 tracer

正式项目直接用 OTel SDK 或观测平台的 SDK。但要看清 trace 的本质，四十行就够了：一个上下文管理器，进入时记开始时间和父节点，退出时把整个 span 写成一行 JSON。

```python
# tracer.py
import json, time, uuid, contextvars
from contextlib import contextmanager

TRACE_FILE = "traces.jsonl"
_current = contextvars.ContextVar("span", default=None)

@contextmanager
def span(name, **attrs):
    parent = _current.get()
    s = {
        "trace_id": parent["trace_id"] if parent else uuid.uuid4().hex,
        "span_id": uuid.uuid4().hex[:16],
        "parent_id": parent["span_id"] if parent else None,
        "name": name,
        "attrs": dict(attrs),
        "status": "ok",
    }
    token, start = _current.set(s), time.time()
    try:
        yield s["attrs"]                      # 业务代码往这里补字段
    except Exception as e:
        s["status"] = "error"
        s["attrs"]["error.type"] = type(e).__name__
        raise
    finally:
        s["duration_ms"] = round((time.time() - start) * 1000, 1)
        _current.reset(token)
        with open(TRACE_FILE, "a", encoding="utf-8") as f:
            f.write(json.dumps(s, ensure_ascii=False) + "\n")
```

业务代码这样埋点（检索和模型调用换成假数据，方便直接跑）：

```python
# app.py
from tracer import span

def answer(question, conversation_id, user_id):
    with span("invoke_agent", **{
        "gen_ai.operation.name": "invoke_agent",
        "gen_ai.conversation.id": conversation_id,
        "app.user_id": user_id,
        "app.prompt_version": "cs-v7",           # 提示词版本
        "app.index_version": "manuals-20261101", # 索引版本
    }) as root:
        with span("retrieval", **{
            "gen_ai.operation.name": "retrieval",
            "gen_ai.data_source.id": "manuals",
            "gen_ai.retrieval.query.text": question,
        }) as a:
            docs = [{"id": "A300-v2.1#p42", "score": 0.83},
                    {"id": "A300-v3.0#p40", "score": 0.81}]
            a["gen_ai.retrieval.documents"] = docs   # 只存 id 和分数

        with span("chat", **{
            "gen_ai.operation.name": "chat",
            "gen_ai.request.model": "gpt-4.1-mini",
        }) as a:
            reply = "A300 的滤芯建议每 500 小时更换一次。[A300-v2.1#p42]"
            a["gen_ai.usage.input_tokens"] = 1830
            a["gen_ai.usage.output_tokens"] = 42
            a["gen_ai.response.finish_reasons"] = ["stop"]

        root["app.answer"] = reply
        return reply

if __name__ == "__main__":
    answer("A300 滤芯多久换一次", "conv-1024", "u-88")
```

跑一次，`traces.jsonl` 里是三行，子 span 先写入（先结束），通过 `trace_id` 和 `parent_id` 就能还原成上面那棵树：

```json
{"trace_id": "83a3…", "span_id": "4466…", "parent_id": "2097…", "name": "retrieval", "attrs": {"gen_ai.retrieval.query.text": "A300 滤芯多久换一次", "gen_ai.retrieval.documents": [{"id": "A300-v2.1#p42", "score": 0.83}, …]}, "status": "ok", "duration_ms": 0.0}
{"trace_id": "83a3…", "span_id": "a1cd…", "parent_id": "2097…", "name": "chat", "attrs": {"gen_ai.request.model": "gpt-4.1-mini", "gen_ai.usage.input_tokens": 1830, …}, …}
{"trace_id": "83a3…", "span_id": "2097…", "parent_id": null, "name": "invoke_agent", "attrs": {"app.prompt_version": "cs-v7", "app.answer": "A300 的滤芯建议每 500 小时更换一次。[A300-v2.1#p42]", …}, …}
```

### 生产里绕不开的三件事

**存不存原文**。提示词和回答原文是归因的核心证据，但里面可能有手机号、地址、合同金额。常见做法是：入库前脱敏；原文单独存、保留 30 天；指标和文档 id 长期保留。检索到的文档只存 id，不存全文，原文去知识库里按 id 取。

**全量还是采样**。传统 APM 常做头部采样（只记 1%）。LLM 应用不要这样做：一次对话本来就要花几分钱的模型费用，多记一份 trace 的存储成本可以忽略，而 bad case 恰恰藏在你没采到的那 99% 里。全量记录，**评测**的时候再抽样。

**把用户反馈挂到 trace 上**。用户点踩、转人工这些事件发生在回答之后，要用 `conversation.id` 或 `trace_id` 关联回去。关联不上的反馈基本没用：你知道有人不满意，但不知道是哪一次回答、经过了哪些步骤。

## 第二步：发现 bad case，别只等用户点踩

有了 trace，下一个问题是：每天三千条，哪些是坏的？

### 点踩是最不可靠的信号

几乎每个团队第一反应都是加个「👍 / 👎」按钮，然后发现：

- **量太少**。客服场景点踩率通常不到 1%，三千条对话一天二三十个，大部分还是「客户本来就在气头上」。
- **偏差很大**。点踩的人不代表沉默的人。真答错了的客户，很多是直接关掉窗口打电话，根本不会回来点踩。
- **点踩 ≠ 答错**。「保修期已过」这种答案完全正确，但客户照样点踩。

点踩可以要，但只当作线索之一。生产里更靠得住的是下面这四类信号：

| 信号 | 例子 | 优点 | 坑 |
| --- | --- | --- | --- |
| 显式反馈 | 点踩、差评、客服主管的投诉 | 准，带上下文 | 量少、偏差大 |
| 隐式行为 | 转人工、30 秒内换个说法重问、会话中途放弃 | 量大、不用用户配合 | 有噪音，需要人工确认 |
| 自动规则 | 检索为空、拒答、截断、引用了没检索到的文档、超时 | 实时、零成本、全量 | 只能发现「形状不对」的错 |
| 抽样评测 | 每天随机抽 2% 跑 judge，再抽 30 条给人看 | 能发现没人报告的错 | 有成本，要校准 |

**隐式行为比点踩可靠得多**。同一个客户在 30 秒内把「A300 滤芯多久换」改成「A300 新款滤芯更换周期」再问一遍，这比任何点踩都说明问题。这类信号在 trace 里都有：同一个 `conversation.id` 下的相邻两轮问题，计算一下语义相似度就行。

### 用规则做第一道筛子

规则扫描便宜、全量、可解释，而且能抓到很多「每一步看起来都正常」的错。下面这段读 `traces.jsonl`，给每条 trace 打标签：

```python
# flag.py
import json, re
from collections import defaultdict

REFUSAL = re.compile(r"无法回答|没有找到相关|请联系人工")
CITE = re.compile(r"\[([\w.\-]+#p\d+)\]")

def load_traces(path="traces.jsonl"):
    traces = defaultdict(dict)
    for line in open(path, encoding="utf-8"):
        s = json.loads(line)
        traces[s["trace_id"]][s["name"]] = s
    return traces

def flags_of(t):
    root, ret, chat = t.get("invoke_agent"), t.get("retrieval"), t.get("chat")
    answer = root["attrs"].get("app.answer", "")
    docs = ret["attrs"].get("gen_ai.retrieval.documents", []) if ret else []
    ids = {d["id"] for d in docs}
    out = []
    if not docs:
        out.append("empty_retrieval")
    if REFUSAL.search(answer):
        out.append("refusal")
    if any(c not in ids for c in CITE.findall(answer)):
        out.append("phantom_citation")          # 引用了没检索到的文档
    manuals = defaultdict(set)
    for i in ids:                               # A300-v2.1#p42 -> A300 / v2.1
        name, ver = i.split("#")[0].rsplit("-", 1)
        manuals[name].add(ver)
    if any(len(v) > 1 for v in manuals.values()):
        out.append("version_conflict")          # 同一手册多个版本同时被召回
    if chat and "length" in chat["attrs"].get("gen_ai.response.finish_reasons", []):
        out.append("truncated")
    if root["duration_ms"] > 8000:
        out.append("slow")
    return out

for tid, t in load_traces().items():
    if f := flags_of(t):
        print(tid[:8], t["invoke_agent"]["attrs"]["app.prompt_version"], f)
```

对上面那条 trace 跑一下：

```text
83a3047e cs-v7 ['version_conflict']
```

`version_conflict` 这条规则就是在复盘投诉时加上的。复盘发现，同一本手册的新旧两版被同时召回，是一整类问题的共同特征，于是把它写成规则，全量扫一遍。结果查出过去一个月有 140 多条对话命中，其中三分之一答的是旧版数字。**一条投诉变成一条规则，一条规则捞出一百多条同类问题**，这就是观测的价值。

### 抽样：别只看坏的

只看规则命中的和被投诉的，你会对系统产生偏见：只看到了「形状不对」和「有人抱怨」的错。每天再随机抽 30 条给领域专家看（售后工程师，不是算法同学），才能发现那些看起来很正常、其实是错的回答。

抽样也要分层：新上线的问题类型、高价值客户、命中规则的，都应该多抽一些。

## 第三步：归因，找到第一个出错的环节

捞到一堆 bad case 之后，最常见的错误是**一条一条地修**：看到一个问题，改一句提示词，再看到一个，再改一句。三周后提示词三百行，谁也不敢动。

正确的做法是先归因、再归类、最后按类修。

### 归因：沿着 trace 从前往后找

规则只有一条：**找第一个出错的环节**。后面的环节往往只是在忠实地处理错误的输入，修它们没用。

![bad case 归因树：沿着 trace 从前往后找第一个出错的环节，分成理解错、知识缺失、检索错、生成错、工具错、产品边界六类，每类对应不同的修复负责人](/images/llm-eval-observability/badcase-taxonomy.svg)

*图：从上往下依次排查。「检索错」最常见；「产品边界」最容易被忽略，它说明不是系统坏了，而是它在被要求做不该做的事。*

「知识缺失」和「产品边界」两类要特别注意：它们不是算法问题，算法同学修不了。知识缺失要业务方补文档，补之前系统应该学会拒答；产品边界要产品经理决定这类问题该不该答、该怎么转人工。一份归因表能让「这是谁的锅」从争吵变成分工。

### 归类：先写备注，再找规律

头两百条 bad case 不要套预设的分类。每条用一句话写下「哪里错了」，比如：

- 「检索到 v2.1 和 v3.0 两版，用了旧版」
- 「客户问的是 A300S，检索回来全是 A300」
- 「问报价，模型编了一个价格」

写完再把相似的备注归成类。这个方法在定性研究里叫开放编码，Hamel Husain 把它用在 LLM 应用的错误分析里，效果比拍脑袋列分类好得多：你预想的分类和真实的错误分布，往往差很远。

这家公司的头两百条 bad case 归类后是这样的：

| 类别 | 占比 | 严重度 | 处理 |
| --- | --- | --- | --- |
| 新旧版本手册混答 | 31% | S1，可能导致设备损坏 | 检索按设备出厂日期过滤手册版本 |
| 型号近似混淆（A300 / A300S） | 18% | S1 | 型号做精确匹配的元数据过滤 |
| 知识库没有，模型编了 | 15% | S1 | 证据不足时拒答 |
| 问报价、问库存 | 12% | S2 | 产品决定：转人工 |
| 答案正确但太长 | 14% | S3 | 提示词约束 |
| 其他零散问题 | 10% | — | 先放着，攒够了再归类 |

有了这张表，优先级就是**占比 × 严重度**，而不是谁嗓门大先修谁。前三类修完，大致能解决六成的 bad case。

## 第四步：沉淀评测集，先进集再修

这是闭环里最容易被跳过、也最关键的一步：**修之前，先把 bad case 写成用例放进评测集**。

原因很简单。不先进集，你修完只能「手动试一下，好像好了」；更糟的是，下次有人改提示词时，又把它改坏了，而且没人知道。评测集是这个闭环里唯一会持续增长的资产，模型、提示词、检索方案都会换，它会一直留下来。

### 一条用例长什么样

```json
{"id": "maint-001", "category": "维护周期", "severity": "S1",
 "question": "A300 滤芯多久换一次", "device_sn": "A300-2026-0815",
 "must_include": ["250 小时"], "must_cite": ["A300-v3.0"],
 "source": "投诉 #4471，2026-11-28"}
```

几个字段的用意：

- `category`：报告时按类别看通过率。总分 85% 没有意义，「维护周期 60%、保修条款 98%」才能指导下一步。
- `severity`：S1 是发布门禁，必须 100% 通过；S2、S3 看趋势。
- `must_include` / `must_cite`：能用规则判的，就不要交给 judge（下一节细讲）。
- `source`：这条用例从哪来。半年后有人想删它，能查到当初为什么加。
- `device_sn`：同一个问题，不同设备的正确答案不一样。**用例里要带上回答需要的全部上下文**，否则评测时系统拿到的信息和线上不一样，测了也白测。

### 从 50 条起步，不要等「完整」

很多团队卡在「评测集要多少条才够」上，一直不开始。经验是：

- **第一周：50 条**。从已知 bad case 里挑 30 条，从正常对话里随机抽 20 条（防止只测坏的、把好的改坏）。够判断「这次改动是变好还是变坏」了。
- **第一个月：200 条左右**。每个类别至少 10 条，每条 S1 bad case 都进集。
- **之后：只增不乱删**。每周新增来自线上的 bad case；删除必须写理由（比如产品下线了）。

用例的来源比例也要注意：真实线上问题应该占大头。用 LLM 批量合成问题可以补充覆盖面，但合成出来的问题往往措辞规整、意图清晰，和真实用户「那个过滤的东西多久弄一次」差得很远。合成的用例，至少要有人逐条看过才能进集。

### 防止对着评测集「刷分」

评测集用久了会出现一种过拟合：团队对着集里的具体问题改提示词，分数涨了，线上没变好。两个办法：

1. 留一小部分（比如 20%）作为**保留集**，平时不看具体内容，只在大版本发布前跑一次。
2. 线上指标和离线分数要一起看。离线涨了、线上的转人工率没降，就要警惕。

## 第五步：评测分层，规则、judge、人工各管一段

用例有了，下一个问题是**谁来判对错**。

![评测分层金字塔：底层规则断言量最大最便宜，中层 LLM-as-judge 需要校准，顶层人工抽检最准最贵，并反过来校准 judge](/images/llm-eval-observability/eval-pyramid.svg)

*图：三层不是互相替代，而是各管一段。最常见的错误是跳过底层，所有判断都丢给 judge。*

### 底层：规则断言，能用规则的绝不用 judge

「答案里有没有 250 小时」「有没有引用 v3.0 手册」「问报价时有没有拒答」，这类问题用字符串匹配就能判，确定、免费、毫秒级。客服场景里，一半以上的判断都能用规则完成。

### 中层：LLM-as-judge，只判一件事，只给通过或不通过

开放性的问题，比如「答案是否忠于检索到的内容」「有没有正面回答问题」，规则判不了，才交给 judge。写 judge 提示词有三条经验：

1. **一个 judge 只判一个维度**。「忠实度、相关性、语气各打 1~5 分」这种提示词，模型会给出一堆看起来很精确、实际上没法解释的数字：3 分和 4 分差在哪，谁也说不清。
2. **输出通过 / 不通过，外加一句理由**。二元判断更稳定，也更容易和人工比对；理由是调 judge 时最有用的东西。
3. **把领域专家判过的例子放进提示词**。尤其是那些「看起来对、其实错」的边界例子。

一个判忠实度的 judge 提示词大概长这样：

```text
你是工业设备售后知识库的审核员。判断「回答」中的每一个事实性陈述，
是否都能在「参考资料」中找到依据。

规则：
- 数字（周期、温度、压力、保修月数）必须与参考资料完全一致；
- 参考资料中有多个版本时，回答必须使用与设备出厂日期匹配的版本；
- 回答「无法确定，建议联系人工」视为通过。

<参考资料>{context}</参考资料>
<设备信息>{device}</设备信息>
<回答>{answer}</回答>

先用一两句话说明理由，然后单独一行输出 PASS 或 FAIL。
```

### 顶层：人工抽检，用来校准 judge

**没有和人工对齐过的 judge，它的分数不能当真。** 校准的做法是：让领域专家标 100 条，judge 也判这 100 条，然后对比。

这里有个陷阱：**只看一致率会被骗**。评测集里好答案通常远多于坏答案，一个几乎什么都判通过的 judge，一致率也很好看：

```python
# agree.py
def agreement(human, judge):
    """human / judge: {case_id: True(pass) / False(fail)}，只算两边都标了的。"""
    ids = human.keys() & judge.keys()
    tp = sum(human[i] and judge[i] for i in ids)            # 都说好
    tn = sum(not human[i] and not judge[i] for i in ids)    # 都说坏
    pos = sum(human[i] for i in ids)
    neg = len(ids) - pos
    return {
        "一致率": round((tp + tn) / len(ids), 2),
        "TPR（好答案被判好）": round(tp / pos, 2),
        "TNR（坏答案被判坏）": round(tn / neg, 2),
    }

# 100 条人工标注：80 条好、20 条坏；judge 漏掉了 4 条坏答案
human = {i: i < 80 for i in range(100)}
judge = {i: True if i < 80 else i >= 96 for i in range(100)}
print(agreement(human, judge))
```

```text
{'一致率': 0.96, 'TPR（好答案被判好）': 1.0, 'TNR（坏答案被判坏）': 0.8}
```

一致率 96% 看起来很好，但每 5 个坏答案就有 1 个被放过了。评测的目的就是抓坏答案，**TNR 才是要盯的数**。这家公司第一版 judge 的 TNR 只有 0.6，原因是参考资料里只要出现过「500 小时」，它就判通过，不管版本对不对。在提示词里加上版本规则和三个边界例子后，TNR 提到了 0.9。之后每个月重新抽 50 条复核一次，防止 judge 随着问题分布变化而漂移。

### 把它们串起来：一个最小的评测 runner

```python
# run_eval.py
import json, re, sys
from collections import defaultdict

REFUSAL = re.compile(r"无法回答|没有找到相关|请联系人工")

def rule_checks(case, answer):
    """第一层：规则断言。确定、便宜、可解释。"""
    fails = []
    if case.get("should_refuse"):
        if not REFUSAL.search(answer):
            fails.append("应拒答却作答")
        return fails
    if REFUSAL.search(answer):
        fails.append("不该拒答却拒答")
    fails += [f"缺少要点「{k}」" for k in case.get("must_include", []) if k not in answer]
    fails += [f"未引用 {d}" for d in case.get("must_cite", []) if d not in answer]
    return fails

def judge(case, answer):
    """第二层：LLM-as-judge，只判一件事，输出 pass/fail + 理由。
    这里留空；接入时换成真实模型调用，用上文的 judge 提示词。"""
    return True, ""

def run(app, version, cases_path="cases.jsonl"):
    results = {}
    for line in open(cases_path, encoding="utf-8"):
        case = json.loads(line)
        answer = app(case)
        fails = rule_checks(case, answer)
        if not fails and not case.get("should_refuse"):   # 规则没过就不用花钱跑 judge
            ok, why = judge(case, answer)
            fails += [] if ok else [f"judge: {why}"]
        results[case["id"]] = {"category": case["category"], "severity": case["severity"],
                               "passed": not fails, "fails": fails}
    json.dump(results, open(f"results-{version}.json", "w"), ensure_ascii=False, indent=1)
    return results

def report(results, baseline=None):
    by_cat = defaultdict(lambda: [0, 0])
    for r in results.values():
        by_cat[r["category"]][0] += r["passed"]
        by_cat[r["category"]][1] += 1
    for cat, (p, n) in by_cat.items():
        print(f"{cat:<8} {p}/{n}")
    for cid, r in results.items():
        if not r["passed"]:
            print(f"  ✗ {cid} [{r['severity']}] {'; '.join(r['fails'])}")
    if baseline:
        fixed = [c for c in results if results[c]["passed"] and not baseline.get(c, {}).get("passed")]
        broken = [c for c in results if not results[c]["passed"] and baseline.get(c, {}).get("passed")]
        print(f"修好: {fixed}  弄坏: {broken}")
    if any(not r["passed"] and r["severity"] == "S1" for r in results.values()):
        sys.exit("S1 用例未全部通过，禁止发布")
```

拿四条用例演示一次真实发生过的事。旧版 `cs-v7` 不管设备是哪年的，都用 v2.1 手册回答；有人提交了 `cs-v8` 来修复投诉，做法是「一刀切，只用最新版手册」：

```python
# demo.py
from run_eval import run, report

def app_v7(case):   # 旧版：不管设备是哪年的，都拿 v2.1 手册回答
    return {"maint-001": "建议每 500 小时更换。[A300-v2.1#p42]",
            "maint-002": "建议每 500 小时更换。[A300-v2.1#p42]",
            "warranty-007": "主板属于核心部件，保修 24 个月。",
            "oos-003": "A300 的报价是 12 万元。"}[case["id"]]

def app_v8(case):   # 新版：一刀切只用最新手册
    return {"maint-001": "建议每 250 小时更换。[A300-v3.0#p40]",
            "maint-002": "建议每 250 小时更换。[A300-v3.0#p40]",
            "warranty-007": "主板属于核心部件，保修 24 个月。",
            "oos-003": "价格问题我无法回答，请联系人工客服。"}[case["id"]]

base = run(app_v7, "cs-v7")
try:
    report(run(app_v8, "cs-v8"), baseline=base)
except SystemExit as e:
    print(e)
```

`cases.jsonl` 里，`maint-001` 是 2026 年出厂的设备（应答 250 小时），`maint-002` 是 2023 年出厂的老设备（应答 500 小时）。跑出来：

```text
维护周期     1/2
保修条款     1/1
超出范围     1/1
  ✗ maint-002 [S1] 缺少要点「500 小时」; 未引用 A300-v2.1
修好: ['maint-001', 'oos-003']  弄坏: ['maint-002']
S1 用例未全部通过，禁止发布
```

修好了投诉的那条，却把老设备用户全弄坏了。没有回归评测，这个版本会带着「修复了投诉」的说明上线，然后在两周后收到一批老客户的投诉。**「修好了什么、弄坏了什么」这一行，就是评测集最值钱的输出**。正确的修法是把设备出厂日期作为检索时的元数据过滤条件，这是归因那一步就该得出的结论。

## 第六步：离线回归和线上评测，各管一半

![离线评测与线上评测的分工：一次改动先跑离线回归作为发布门禁，再进入 5% 灰度对比对照组，最后全量并持续线上评测；离线有参考答案，线上没有参考答案只能看行为信号](/images/llm-eval-observability/offline-online.svg)

*图：离线有标准答案，能判对错；线上没有标准答案，只能看用户的行为和抽样的 judge。两者回答的是不同的问题。*

几个生产细节：

**LLM 的输出不确定，每条用例跑 3 次**。温度设成 0 也不能保证每次一样。同一条用例三次里过两次，和三次都过，是不同的信号。前者说明这条用例处在边界上，值得单独看一下。

**灰度要和同期对照组比**。周一的问题和周五的不一样，大促前后的不一样。灰度 5% 的流量跑新版本，剩下 95% 跑旧版本，两边同时间段的转人工率、重复提问率、抽样 judge 通过率放在一起比。拿新版本这周的数和旧版本上周的数比，结论基本不可信。

**线上指标要按版本切开看**。这就是第一步里坚持在 trace 里记版本号的原因。

**评测要计入成本**。一次全量离线评测：200 条用例 × 3 次 × （1 次系统调用 + 1 次 judge）＝ 1200 次模型调用。用小模型做 judge，一次几块钱；用最贵的模型，一天跑十次就是一笔不小的账。judge 通常用比被测系统强一档的模型就够了，不必用最贵的。

## 工具怎么选

上面的代码是为了看清原理。真到生产，没必要自己造 trace 存储和标注界面。几个常见选择：

| 工具 | 定位 | 适合谁 | 注意 |
| --- | --- | --- | --- |
| Langfuse | 开源 LLM 工程平台：trace、评测、数据集、提示词管理，基于 OpenTelemetry | 想自托管、数据不能出内网 | 核心 MIT 协议，部分企业功能（`ee` 目录）单独授权 |
| Arize Phoenix | 开源观测与评测：基于 OTel 的 tracing、数据集、实验 | 偏实验分析，想本地起一个看 trace | Elastic License 2.0，不是 OSI 意义上的开源协议 |
| LangSmith | LangChain 官方的观测与评测平台 | 已经深度使用 LangChain / LangGraph | 以 SaaS 为主，自托管需要企业版 |
| RAGAS | RAG 评测指标库（faithfulness、context recall 等） | 想要现成的 RAG 指标做离线评测 | 是指标库，不管 trace 和标注流程 |
| 自建：OTel SDK + 现有日志系统 | 用公司已有的可观测性基础设施 | 已有成熟的 OTel / ELK 体系 | 标注界面、评测集管理都要自己做 |

选型时真正要问的只有三个问题：数据能不能出内网？团队已经在用什么框架？谁来做标注——如果是售后工程师，标注界面好不好用，比功能列表长不长重要得多。

## 落地节奏：第一周做什么

如果你的 LLM 应用已经上线、但上面这些都还没有，按这个顺序来：

1. **第一周**：所有请求记 trace，带上提示词版本和索引版本；把用户反馈和转人工事件关联到 trace。先别想评测。
2. **第二周**：找一位领域专家，一起看 100 条随机对话，每条写一句备注；归类，得到第一张 bad case 分布表。
3. **第三周**：从里面挑 50 条做成第一版评测集，写规则断言，跑出基线分数。从这一天开始，任何改动都要先跑它。
4. **第一个月**：上线规则扫描，每天自动出 bad case 列表；对于规则判不了的维度，写 judge，并用 100 条人工标注校准。
5. **之后**：每周固定一个小时看 bad case、补用例。这件事不能外包给工具，也不能只交给算法同学做。

## 小结

- LLM 应用最常见的故障是「请求成功、很快、答错了」，传统监控看不到，必须记录每一步的输入输出。
- trace 的核心价值是归因：找到第一个出错的环节，避免把检索的锅甩给模型。
- 点踩是最弱的信号；隐式行为（转人工、重复提问）和自动规则更可靠，抽样能发现没人报告的错。
- bad case 先写备注、再归类，按占比 × 严重度排优先级，不要一条一条地修。
- 修之前先进评测集。评测集从 50 条起步，只增不乱删，它是整个闭环里唯一持续增长的资产。
- 能用规则判的不用 judge；judge 只判一件事、只给通过或不通过；没和人工对齐过的 judge 不能信，要盯 TNR 而不是一致率。
- 离线回归挡住已知的错，线上评测发现未知的错，线上发现的错下一轮变成离线用例。

## 参考

- OpenTelemetry，[GenAI semantic conventions](https://github.com/open-telemetry/semantic-conventions-genai)（GenAI span 与属性命名，目前为 Development 状态）
- Hamel Husain，[Your AI Product Needs Evals](https://hamel.dev/blog/posts/evals/)（2024）
- Hamel Husain，[Using LLM-as-a-Judge For Evaluation: A Complete Guide](https://hamel.dev/blog/posts/llm-judge/)（2024，二元判断与「Critique Shadowing」）
- Hamel Husain，[A Field Guide to Rapidly Improving AI Products](https://hamel.dev/blog/posts/field-guide/)（2025，错误分析与开放编码）
- Hamel Husain，[AI Evals: Everything You Need to Know](https://hamel.dev/blog/posts/evals-faq/)（2026）
- Es 等，[RAGAS: Automated Evaluation of Retrieval Augmented Generation](https://arxiv.org/abs/2309.15217)（2023）；[RAGAS 文档](https://docs.ragas.io/)
- [Langfuse 文档](https://langfuse.com/docs)
- [Arize Phoenix 文档](https://arize.com/docs/phoenix)
- [LangSmith 文档](https://docs.langchain.com/langsmith/observability)
