---
title: 从 RAG 到 Agentic RAG：检索增强的四次进化
description: 用一家工业设备公司的知识库问答做例子，把 RAG 的四代架构拆开：Naive RAG 为什么上线三个月就崩，Advanced RAG 在检索前后加了什么，Modular RAG 怎么把管道拆成可替换模块，Agentic RAG 又如何把检索降级成 Agent 手里的一件工具。附技术迁移对照、长上下文的账，以及成本与评测的取舍。
date: 2026-12-06T22:10:00+08:00
tags: [RAG, Agent, LLM]
---

## 一个每天都在发生的问题

一家做工业设备的公司，售后知识散在三个地方：产品手册是 PDF，维修工单在系统里，合同是扫描件。客服每天要回答两类问题——「XX 型号的滤芯多久换一次」和「去年那批机器的保修条款怎么算」。

第一版 RAG 两周就上线了：把手册切块、算向量、存进向量库；用户提问就取最相似的五个块，塞进提示词让模型回答。Demo 很惊艳，看着有八成准确率。

上线三个月，答对率掉到六成。掉分的地方很集中：

- 用户问「耗材」，检索不到写着「易损件」的那一页；
- 问两个型号的对比，只能拿到其中一个型号的资料；
- 手册里根本没有的问题，模型照样编得像模像样。

这三个失败，对应后面三次架构升级。接下来把这条路径拆开：每一代到底补了哪一个洞，代价是什么，以及为什么最后一步会把「检索」整个交出去。

![四代 RAG 架构：Naive RAG 一条直线、Advanced RAG 在检索前后各加一道工序、Modular RAG 拆成可替换模块、Agentic RAG 由模型在循环里决定要不要检索](/images/rag-to-agentic-rag/generations.svg)

*图：每一代新增的环节用橙色标出。四代不是替代关系，上一代的模块往往变成下一代里的一个零件。*

## 第一代：Naive RAG，把检索当成一次函数调用

结构简单到可以画在餐巾纸上：离线把文档切块、嵌入、入库；在线把问题嵌入、取 top-k、拼进提示词。

![Naive RAG 的两段：离线把文档切块、嵌入、存入向量库只做一次；在线每次提问都要嵌入、检索 top-k、拼提示词再生成](/images/rag-to-agentic-rag/naive-pipeline.svg)

*图：上半段只跑一次，下半段每个问题都跑。所有失败都出在下半段那条直线上。*

最小实现不到四十行，不依赖向量库，一个列表加余弦相似度就够：

```python
import math
from openai import OpenAI

client = OpenAI()
CHAT_MODEL = "gpt-4.1-mini"          # 换成你手头的模型
EMBED_MODEL = "text-embedding-3-small"

def chunk(text: str, size: int = 500, overlap: int = 50) -> list[str]:
    step = size - overlap
    return [text[i:i + size] for i in range(0, len(text), step)]

def embed(texts: list[str]) -> list[list[float]]:
    resp = client.embeddings.create(model=EMBED_MODEL, input=texts)
    return [d.embedding for d in resp.data]

def cosine(a: list[float], b: list[float]) -> float:
    dot = sum(x * y for x, y in zip(a, b))
    return dot / (math.sqrt(sum(x * x for x in a)) * math.sqrt(sum(y * y for y in b)))

# 离线：建索引，只做一次
chunks = chunk(open("manual.md").read())
vectors = embed(chunks)

def ask(question: str) -> str:
    q = embed([question])[0]
    top = sorted(zip(chunks, vectors), key=lambda p: cosine(q, p[1]), reverse=True)[:5]
    context = "\n\n".join(c for c, _ in top)
    resp = client.chat.completions.create(
        model=CHAT_MODEL,
        messages=[{
            "role": "user",
            "content": f"只根据以下资料回答，找不到就说不知道。\n\n{context}\n\n问题：{question}",
        }],
    )
    return resp.choices[0].message.content
```

> [!NOTE]
> RAG 原论文（Lewis 等人，2020）并不是这么做的。原版把检索器和生成器一起端到端训练，检索结果是可微的中间变量。工程界广泛采用的「切块 + 向量库 + top-k」，其实是把这个想法简化成了一次性的检索管道。简化带来了落地速度，也带走了「检索得好不好」的判断能力。

这条直线有三个结构性问题：

1. **切块是瞎切的。** 按 500 字切，正好把一张参数表切成两半，标题留在上一块。检索到的块里没有「这是哪个型号」。
2. **查询和文档说的不是一种话。** 用户说「耗材」，文档写「易损件」；用户说「多久换」，文档写「保养周期」。向量相似度对同义不同词并不总是可靠。
3. **k 是常数，没有判断。** 五个块里两个相关、三个噪音，模型照样得读；库里压根没有答案时，它也能编出一段——提示词里那句「找不到就说不知道」只是一个请求，不是一个校验。

第三条最致命：**Naive RAG 里没有任何一个环节在问「检索对了吗」。**

## 第二代：Advanced RAG，在检索前后各加一道工序

既然问题出在检索质量，那就在检索的前后各加杠杆。

**检索前，先把问题变成好检索的样子。**

- **查询改写。** 把「滤芯多久换」改成「滤芯 更换周期 保养」，或者一次生成三个不同说法并行召回，再取并集。
- **HyDE。** 先让模型写一段「可能的答案」，再用这段假答案去检索。逻辑是答案和答案的措辞，比问题和答案更接近。代价是每次提问多一次生成。
- **元数据过滤。** 型号、年份、文档类型先做硬过滤，把「去年那批机器」变成约束，而不是指望向量理解时间。
- **父子块。** 用小块去检索，命中之后把包含它的大块喂给模型。检索精度和上下文完整各取一半。

**检索后，把噪音挤出去。**

- **精排（rerank）。** 用 cross-encoder 把问题和每个候选块拼在一起打分，比向量相似度准得多，但只能对小候选集做，通常二十到五十个。
- **上下文压缩。** 把块里与问题无关的句子删掉，省 token，也减少干扰。
- **Contextual Retrieval。** Anthropic 2024 年公开的做法：在嵌入和建 BM25 索引之前，先让模型给每个块补一句「这段属于哪份文档、哪一章、讲什么」，再拿补全后的文本去索引。他们公布的数据里，top-20 检索失败率相对下降 49%，再叠加重排是 67%。

效果立竿见影，但这条线还是直的：所有问题走同一条路，检索依然只发生一次。

「A 型号和 B 型号的保修期差多少」需要两次检索；「上季度返修最多的型号，它的滤芯多久换」需要先查结构化数据、再查文档。直线管道只给一次机会，而且它依然不知道库里到底有没有答案。

## 第三代：Modular RAG，把管道拆成可替换的模块

2023 年底那篇综述把这一代叫 Modular RAG：不再是固定管道，而是检索、生成、增强三类模块的自由组合。工程上最明显的变化有三个：路由、多路召回、迭代。

- **路由。** 按问题类型选数据源：问型号走向量，问数量走 SQL，问条款走关键词。
- **多路召回与融合。** 不同检索器各取二十条，用 RRF 按名次倒数融合。别按分数加权——不同检索器的分数根本不是一个量纲。
- **迭代检索。** 拿到第一轮证据后判断还缺什么，再查一轮。

真正让这一代成形的是四个技术，它们各自补一个洞：

- **Self-RAG**（2023 年底，ICLR 2024）把四种判断做成特殊的 reflection token 训进模型：要不要检索、检索到的相不相关、答案有没有被证据支持、答案有没有用。模型自己决定什么时候查、查完自评。代价是要微调，拿现成 API 调不出来。
- **CRAG**（2024 年初）在检索后加一个轻量评估器，把结果分成正确、错误、模糊三档。错误就丢掉，转去搜索；模糊就两条路都走。它最重要的贡献，是承认「这一批检索结果可能整体不可用」。
- **RAPTOR**（2024）把文档递归聚类、逐层摘要成一棵树。检索时既能在叶子查细节，也能在高层的摘要里回答「这份手册整体怎么规定」。
- **GraphRAG**（2024，微软）用 LLM 抽实体和关系建图，再对社区生成摘要。回答「整个语料里有哪些风险主题」这种全局问题时，比向量 top-k 高一个层级。

| 技术 | 补哪种失败 | 插在哪一环 | 代价 |
| --- | --- | --- | --- |
| HyDE | 问法和文档对不上 | 检索前 | 每次查询多一次生成 |
| 父子块 | 切块割裂上下文 | 索引 | 索引变大，映射要维护 |
| Contextual Retrieval | 块脱离原文后语义丢失 | 索引 | 建库时每块多一次 LLM 调用 |
| Rerank | top-k 噪音 | 检索后 | 多一次推理，延迟加 200~500ms |
| Self-RAG | 该不该查没人判断 | 生成 | 必须微调模型 |
| CRAG | 检索结果可能整体错 | 检索后 | 多一个评估器，它自己也会错 |
| RAPTOR | 只能查细节，查不了全局 | 索引 | 建树贵，更新麻烦 |
| GraphRAG | 跨文档关系与全局问题 | 索引 + 检索 | 抽取和摘要都很贵 |
| Agentic RAG | 流程写死，不会随机应变 | 编排 | 延迟、token、可预测性 |

但模块怎么串，还是人写死的。路由规则写「问型号走向量、问数量走 SQL」，遇到中间那种混合问题就崩。你没法把所有问题类型枚举完；更麻烦的是，真实用户的问题经常是边问边改的。

## 第四代：Agentic RAG，把检索交出去

这一代的核心变化一句话能说完：**检索从「管道里的一个阶段」，变成「Agent 手里的一件工具」。**

调不调、调哪个、调几次、换什么词，由模型在循环里决定。代码只负责提供工具和边界。

![Agentic RAG 的循环：Agent 决定调哪个工具、检索多少次，评估证据够不够，不够就改写问题再检索，够用才生成答案，始终不够则拒答](/images/rag-to-agentic-rag/agentic-loop.svg)

*图：评估节点是这一代和前几代的分水岭——它让「检索不够」变成一条可以走回去的边，而不是一次失败。*

三种常见形态，复杂度递增：

1. **单 Agent + 检索工具。** 绝大多数生产系统就是这个。别被「多 Agent」唬住，一个会反复检索、会判断证据的 Agent，已经能覆盖大部分场景。
2. **多 Agent 分工。** 检索、分析、校验各一个，适合报告生成这类长任务。收益是每段更专注，代价是交接时的信息损耗和成倍的路由成本。
3. **有记忆的 Agent。** 跨会话记住用户偏好和已有结论，检索对象从文档扩展到「记忆」。这是 RAG 和长期记忆开始合流的地方。

用 LangGraph 把这套循环写出来，核心就是一个带条件边的状态图：

```python
from operator import add
from typing import Annotated, TypedDict
from langgraph.graph import StateGraph, START, END

class State(TypedDict):
    question: str
    docs: Annotated[list[str], add]   # 多轮检索的证据要累积，不能覆盖
    rounds: int

MAX_ROUNDS = 2

# retriever / judge / rewriter / answerer 都是你自己的函数；
# 后三个用小模型，别用主模型。
def retrieve(state: State) -> dict:
    docs = retriever.invoke(state["question"])
    return {"docs": [d.page_content for d in docs], "rounds": state["rounds"] + 1}

def grade(state: State) -> str:
    """判断证据够不够，返回下一个节点名。"""
    if judge(state["question"], state["docs"]) == "sufficient":
        return "generate"
    return "rewrite" if state["rounds"] < MAX_ROUNDS else "give_up"

def rewrite(state: State) -> dict:
    return {"question": rewriter(state["question"], state["docs"])}

def generate(state: State) -> dict:
    return {"answer": answerer(state["question"], state["docs"])}

def give_up(state: State) -> dict:
    return {"answer": "知识库里没有足够的依据，建议转人工。"}

graph = StateGraph(State)
for name, fn in [
    ("retrieve", retrieve), ("rewrite", rewrite),
    ("generate", generate), ("give_up", give_up),
]:
    graph.add_node(name, fn)

graph.add_edge(START, "retrieve")
graph.add_conditional_edges("retrieve", grade, {
    "generate": "generate",
    "rewrite": "rewrite",
    "give_up": "give_up",
})
graph.add_edge("rewrite", "retrieve")   # 改完问题，回到检索
graph.add_edge("generate", END)
graph.add_edge("give_up", END)

app = graph.compile()
app.invoke({"question": "去年那批机器的保修条款怎么算？", "docs": [], "rounds": 0})
```

几个真实实现里必须处理的点：

- `docs` 用了 `Annotated[list, add]` 的 reducer。多轮检索的证据要累积，直接返回新列表会把上一轮的证据覆盖掉。
- 循环必须有上限。`MAX_ROUNDS` 是成本和延迟的刹车，没有它，一个含糊的问题能让账单翻十倍。
- `grade` 和 `rewrite` 都该用小模型。它们做的是判断和改写，不是创作，用主模型纯属浪费。
- 评估器也会错。把「评估通过」当成真理，会把正确证据判掉；所以评估结果要做日志，定期拿真实问题回看。

和前三代最本质的区别，是控制流的位置：前三代的控制流在代码里，这一代在模型的决策里。这换来了弹性，也换走了确定性——同一个问题，今天两轮、明天五轮；P95 延迟和 token 成本跟着波动；调试从「看日志」变成「看轨迹」。

### 业界的另一条迁移：干脆不用向量检索

2025 年 5 月，Claude Code 的作者在播客里讲过一个决定：早期版本用过向量检索，后来把嵌入管线、本地向量库、分块策略全删了，换成让 agent 自己 `grep`。理由是代码库变得太快，索引永远滞后；grep 是精确匹配，agent 可以自己换关键词、自己看目录、自己读文件。

2026 年，Cursor 也有工程师公开表示更倾向 grep 式的本地检索，而不是 embedding 索引。理由是 agent 能连续试几个候选词，比一次语义检索更接近人找代码的方式。

这件事容易被读成「向量检索没用了」，其实不是。它说明的是：**当模型有能力自己决定怎么找，检索就可以退化成一组原始工具**——全文搜索、SQL、文件读取、网页抓取。向量检索只是其中一种，适合语料大、问法模糊、需要语义泛化的场景；grep 适合精确、结构化、变化快的场景。

代价也很实在：搜索会烧上下文。语料越大，agent 越容易在无关文件里打转。所以这条路的隐含前提是上下文窗口够大、token 够便宜——这恰好是长上下文模型带来的变化。

## 横向对照：这些技术到底插在哪一环

![RAG 技术迁移矩阵：按索引、查询、召回、重排、编排五个环节，看 2020 到 2026 年每个环节分别换上了哪些技术](/images/rag-to-agentic-rag/migration.svg)

*图：横向看是时间，纵向看是环节。没有哪一代把上一代全换掉，只是同一环节上的做法在依次升级。*

把四代放在一张表里，差异就清楚了：

| | Naive | Advanced | Modular | Agentic |
| --- | --- | --- | --- | --- |
| 检索次数 | 1 | 1（可多路） | 1~N（流程定） | 1~N（模型定） |
| 谁决定流程 | 代码 | 代码 | 代码，可配置 | 模型 |
| 能否拒答 | 不能 | 勉强 | 能 | 能，还能反问澄清 |
| 典型延迟 | 约 2s | 3~5s | 5~10s | 8~20s 以上 |
| 主要失败模式 | 检索不准 | 检索准了，流程不匹配 | 模块对，编排僵 | 不可预测、成本高 |

「典型延迟」是量级，不是承诺。同一代架构换个模型、换个向量库，数字能差一倍。

## 长上下文来了，还要 RAG 吗

这是 2025 年以来被问得最多的问题。答案不是「要」或「不要」，而是要看长上下文解决的是哪个问题。

**它解决「能塞多少」，不解决「该塞什么」。**

三组证据：

- **中间丢失。** Lost in the Middle（Liu 等人，2023）发现，相关信息放在长上下文的开头或结尾时效果最好，放在中间会显著变差，即使模型号称支持长上下文。
- **上下文腐烂。** Chroma 2025 年测了 18 个模型，发现在简单任务上，输入越长，可靠性越低——远没到窗口上限就开始退化。而且信息的组织方式，比「在不在里面」更重要。
- **成本。** 按现在的 API 价格，把百万 token 全量塞进去，单次输入成本大约是只送五千 token 上下文的检索方案的两百倍；即使算上 prompt caching 的折扣，量级差仍在几十倍。问答量一大，这就不是优化问题，是商业模型问题。

还有两个工程问题，长上下文绕不过去：

- **权限。** 检索可以在召回时按用户过滤；把整个语料塞进上下文，等于让模型自己守门。
- **新鲜度。** 上下文是快照，知识库每天都在变。检索每次读的是最新索引。

所以判断规则很朴素：

- 语料能塞进窗口的四分之一、基本不变、每天查询不到几十次 → 直接塞，别上检索。
- 语料大、天天变、有权限、查询量大 → 检索。
- 介于两者之间 → 两者都用：先检索把范围缩到几十页，再让长上下文通读。

真正变的是检索的粒度：从「取五个块」变成「选一批文档」。选哪些文档，仍然是个检索问题。

## 成本、延迟与评测：Agentic RAG 不是免费的

Agentic 的弹性是用钱和延迟换的。一次查询的模型调用大致是这样：

| 方案 | 每次请求的模型调用 | 延迟量级 |
| --- | --- | --- |
| Naive | 1 次嵌入 + 1 次生成 | 约 2s |
| Advanced | 1 次改写 + 1 次嵌入 + 1 次精排 + 1 次生成 | 3~5s |
| Agentic | 1~2 次判断 + 2~5 次检索 + 1~2 次改写 + 1 次生成 | 8~20s |

延迟还不只是慢：多次调用意味着首字延迟被拉长，流式输出掩盖不了前面的思考停顿。客服这类场景，超过五秒用户就开始怀疑系统挂了。

评测也要跟着变。RAGAS 提出的四个基础指标仍然是最小集合：

- **faithfulness**：答案里的每个断言，能不能在检索到的上下文里找到依据；
- **response relevancy**：答案有没有正面回答问题；
- **context precision**：相关块是不是排在前面；
- **context recall**：该找到的块有没有找到。

Agentic 还要额外记四个数：平均检索轮数、工具调用成功率、单次查询 token、拒答准确率。前三个决定成本，最后一个决定它会不会在该说「不知道」的时候硬编。

也需要泼一盆冷水：**很多场景不该上 Agentic。**

| 症状 | 先试什么 |
| --- | --- |
| 答案混进不相关段落 | 加 rerank |
| 明明有答案却查不到 | 查询改写、混合检索、Contextual Retrieval |
| 经常编造 | 证据评估 + 拒答 |
| 需要跨文档比较、多跳推理 | Agentic 循环、GraphRAG |
| 延迟已经五秒还在涨 | 别上 Agentic，先砍轮数 |
| 问题就是几十条 FAQ | Advanced RAG 就够，甚至不用向量库 |

## 落地路线：从哪开始，什么时候升级

大部分团队遇到的是下面这几类失败，而不是「架构不够新」：

![六种上线后的典型失败，以及各自补上的技术：切块割裂、用词不一致、top-k 噪音、一次检索就结束、没有证据也编、多跳问题拆不开](/images/rag-to-agentic-rag/failure-map.svg)

*图：左边是症状，右边是药。先确认症状，再决定升级到哪一代。*

如果现在从零做一个知识库问答，顺序大概是：

**第 0 步：先建评测集。** 五十到一百条真实问题，配上标准答案和出处。没有这个，后面每一步升级都只能靠感觉。

**第 1 步：混合检索 + 精排。** 这是性价比最高的一步。BM25 补向量对专有名词和型号的迟钝，精排补 top-k 的噪音。多数系统到这一步就能用。

**第 2 步：查询改写、元数据过滤、拒答。** 这三件事解决「查不到」和「乱编」，成本远低于上 Agent。

**第 3 步：Agentic。** 触发条件很具体：问题需要多跳、需要跨数据源、需要根据中间结果改问题。上去之后必须配轮数上限和成本监控。

每一步都用评测集证明有提升。业界的迁移路径不是「谁新用谁」，而是「上一层的失败被量出来之后，才换下一层」。

## 小结

- Naive RAG 的问题不是检索不准，是没有任何一步在检查检索对不对。
- Advanced RAG 在检索前后加杠杆，把「查得到」做好，但流程仍然是直线。
- Modular RAG 把管道拆成模块，Self-RAG、CRAG、RAPTOR、GraphRAG 各补一个洞，但编排还是人写死的。
- Agentic RAG 把检索降级成工具，控制流交给模型，换来弹性和拒答能力，代价是延迟、成本、可预测性。
- 长上下文没有杀死 RAG，它改变的是检索的粒度：从取几个块，变成选一批文档。
- 升级的理由应该是评测集上的失败，而不是「业界都在用」。

## 参考

- Lewis 等，[Retrieval-Augmented Generation for Knowledge-Intensive NLP Tasks](https://arxiv.org/abs/2005.11401)（2020）
- Gao 等，[Retrieval-Augmented Generation for Large Language Models: A Survey](https://arxiv.org/abs/2312.10997)（2023，Naive / Advanced / Modular 三代划分）
- Gao 等，[Precise Zero-Shot Dense Retrieval without Relevance Labels](https://arxiv.org/abs/2212.10496)（HyDE，2022）
- Asai 等，[Self-RAG: Learning to Retrieve, Generate, and Critique through Self-Reflection](https://arxiv.org/abs/2310.11511)（ICLR 2024）
- Yan 等，[Corrective Retrieval Augmented Generation](https://arxiv.org/abs/2401.15884)（CRAG，2024）
- Sarthi 等，[RAPTOR: Recursive Abstractive Processing for Tree-Organized Retrieval](https://arxiv.org/abs/2401.18059)（ICLR 2024）
- Edge 等，[From Local to Global: A Graph RAG Approach to Query-Focused Summarization](https://arxiv.org/abs/2404.16130)（微软，2024）
- Anthropic，[Introducing Contextual Retrieval](https://www.anthropic.com/engineering/contextual-retrieval)（2024）
- Liu 等，[Lost in the Middle: How Language Models Use Long Contexts](https://arxiv.org/abs/2307.03172)（2023）
- Chroma，[Context Rot: How Increasing Input Tokens Impacts LLM Performance](https://research.trychroma.com/context-rot)（2025）
- Es 等，[RAGAS: Automated Evaluation of Retrieval Augmented Generation](https://arxiv.org/abs/2309.15217)（2023）
- Singh 等，[Agentic Retrieval-Augmented Generation: A Survey on Agentic RAG](https://arxiv.org/abs/2501.09136)（2025）
- LangChain，[Build a custom RAG agent with LangGraph](https://docs.langchain.com/oss/python/langgraph/agentic-rag)
- Latent Space，[Boris Cherny 与 Claude Code 的 agentic search](https://latent.space/wiki/boris-cherny/)
