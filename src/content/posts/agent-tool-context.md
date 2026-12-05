---
title: Agent 是怎么收敛工具的：从 47 个到 5 个
description: 工具和 MCP server 越接越多，上下文被工具定义吃掉，模型还开始选错工具。按「砍、分组、检索、搜索、隔离、MCP 收敛」六层拆开，每层给出可跑的 LangChain v1 代码，最后算一笔 prompt caching 的反向账。
date: 2026-12-05T10:00:00+08:00
tags: [Agent, LLM, AI]
---

## 小周的 Agent 学会了答非所问

前两篇文章里，小周的 Agent 只有三个工具：查订单、查库存、发邮件。跑得挺好。

三个月后，事情变复杂了。公司把订单、库存、物流、CRM、财务五个系统都包成了 MCP server 挂上去，每个 server 暴露七八个工具，加上内部几个自研的，一共四十七个。周会上大家都很满意：一个 Agent，打通所有系统。

上线第二周，投诉来了。

客户问「我这单发到哪了」，Agent 去调了财务的 `query_invoice`。客户问「这个月开了几张发票」，它反过来去问物流接口要运单号。没有报错，没有超时，回答得流畅、礼貌、格式正确——**只是答的是另一个问题**。

小周把日志拉出来，第一眼看到的不是工具调错了，是每一条请求的请求体都长得吓人：

```
tools: 47 个
input_tokens: 21,384
```

那条用户消息只有十一个字。剩下的两万多 token 里，一万一千是**工具说明书**：四十七份 name、description、JSON Schema，每一轮原样重发一遍，不管这一轮用不用得上。

这才是「工具太多」真正贵的地方。它不止是账单问题，还是准确率问题——**上下文溢出会抛异常，你能看见；注意力被稀释不抛异常，你只能靠投诉发现。**

这篇接着前两篇往下讲：怎么在不删功能的前提下，把每轮塞给模型的工具从 47 个降到 5 个左右。按成本从低到高排六层：砍、分组、检索、搜索、隔离、MCP 收敛。每层都有取舍，没有一层是免费的。

> [!NOTE]
> 前两篇分别讲了工具调用的原始报文（[《Agent 是怎么调用工具的》](/posts/agent-tool-calling/)）和 MCP 协议本身（[《Agent 是怎么调用 MCP 的》](/posts/agent-mcp/)）。这篇默认你已经知道 `tools` 数组里放的是什么，以及 MCP server 是怎么把工具暴露出来的。

## 先把账算清楚

在动手改任何东西之前，先把它量出来。这不是工程洁癖——**「工具太多」是个感觉，而感觉没法拿来排优先级**。你需要知道是 8k 还是 40k，才知道值不值得为它写中间件。

模型看到的工具长这样（上一篇拆过，这里只提一句）：一段 JSON，`name`、`description`、`parameters`。它跟你的 Python 函数没有任何关系，纯粹是文字。所以它的成本也纯粹是文字的成本：**发给模型的东西，都要按 token 计费，也都占上下文窗口**。

量法很简单，把所有工具转成 OpenAI 那套格式，序列化之后数 token：

```python
import json
import tiktoken
from langchain_core.utils.function_calling import convert_to_openai_tool


def measure_tools(tools, encoding_name: str = "cl100k_base") -> dict:
    """把工具清单序列化，统计它在一轮请求里固定占用的 token。"""
    enc = tiktoken.get_encoding(encoding_name)
    payload = json.dumps(
        [convert_to_openai_tool(t) for t in tools],
        ensure_ascii=False,
    )
    total = len(enc.encode(payload))
    per_tool = {
        t.name: len(enc.encode(json.dumps(convert_to_openai_tool(t), ensure_ascii=False)))
        for t in tools
    }
    return {"total": total, "per_tool": per_tool}
```

拿四十七个典型工具跑一遍——订单、库存、物流、CRM、财务五个域，每个域七八个，参数一到四个。跑两次，只改一件事：描述的写法。

| 版本 | 工具数 | 合计 | 平均每个 | 其中 description |
| --- | --- | --- | --- | --- |
| 描述压到三十到八十字 | 47 | 3,856 | 82 | 1,124（29%） |
| 描述照着内部文档抄一遍 | 47 | 10,852 | 231 | 6,952（64%） |

同一批工具，**差 2.8 倍**。多出来的七千 token，一个字的新功能都没带来，全是「本工具通过内部网关转发请求，请注意参数格式……」这类话。

这张表把后面几节的顺序定死了：**工具的 token 成本里，描述占了六成以上。**在你为「工具太多」写中间件之前，先看看是不是描述太胖。如果有人给你看过两万 token 的工具清单，那多半不是工具数量的问题——英文长 docstring 叠加逐字段说明，单个工具三百到五百 token，四十七个就接近两万。

> [!NOTE]
> 数字用 `tiktoken` 的 `cl100k_base` 编码统计，中文大致一到两字一个 token。换模型换分词器绝对值会有百分之十上下的偏差，看量级就够，别拿它当账单核对。上面那段 `measure_tools` 换成你自己的工具列表就能跑。

顺带量了个对照组：只绑五个核心工具（每个域挑一个最常用的），397 token。**从一万一千降到四百，九成的开销在这一步就没了。**后面几节所有的方案，说到底都在做同一件事：决定这一轮该看见哪五个。

![上下文预算：工具定义每轮固定占一块，历史消息越滚越多，留给回答和推理的空间被两头挤压](/images/agent-tool-context/budget.svg)

*图：四十七个工具的定义每轮固定占掉一块，跟历史消息一起挤占同一份预算。*

## 工具多了不只是贵，还会变笨

上一节算的是钱。钱能接受的话，是不是就不用管了？

不能。因为工具清单不只是**输入**，它还是**模型的候选集**。选工具这件事，本质是一次分类：从 N 个候选里挑一个。N 从 3 涨到 47，分类难度不是线性上升的。

三个具体的退化方式：

**一、名字相近的工具互相吸走概率。** `query_order`、`search_orders`、`get_order_detail`、`list_order_items`——四个都合理，人也要想一下。模型读一遍描述，挑了一个语义最接近的，但那是订单列表不是物流轨迹。错误不在参数上，**在选谁上**，而且这个错误不会报错，只会让下一轮的回答跑偏。

**二、描述越长，越容易被选中。** 这是很反直觉的一条：在一堆工具里，`description` 写得最详细、关键词最多的那个，被误选的概率明显更高。于是团队里每个人都想「让我的工具被选中」，都往描述里加词，四十七份描述一起膨胀——这是**公地悲剧**，不是谁的错。

**三、上下文里真正该看的被挤走了。** 系统提示词里的规则、用户贴进来的那张表格、上一轮查到的库存数，全都和那一万一千 token 的工具说明抢注意力。模型不是查表机，没有「只读 tools 字段」的开关。

> [!NOTE]
> 这三条在论文里各有各的名字（tool selection accuracy、distractor sensitivity、context dilution），但工程上的结论只有一句：**工具清单要当成提示词的一部分来设计，而不是当成 API 文档来堆。**

## 第一步永远是砍：合并、删繁、瘦身

在写任何中间件之前，先问一个问题：这四十七个工具，真的需要四十七个吗？

大部分接得太多的 Agent，砍掉三分之一不损失任何能力。三种砍法，按收益排序：

**合并同质工具。** `get_user_email`、`get_user_phone`、`get_user_address` 三个工具，其实是同一个接口的三个字段：

```python
# 砍之前：三份 schema、三段描述、三次可能的选择
@tool
def get_user_email(user_id: str) -> str:
    """查询用户的邮箱地址。"""
    ...

@tool
def get_user_phone(user_id: str) -> str:
    """查询用户的手机号。"""
    ...

@tool
def get_user_address(user_id: str) -> str:
    """查询用户的收货地址。"""
    ...


# 砍之后：一份 schema，一个枚举参数
from typing import Literal

@tool
def get_user(user_id: str, field: Literal["email", "phone", "address"]) -> str:
    """按 user_id 查询用户的单个字段。field 取 email、phone、address 之一。"""
    ...
```

三份变一份，token 降到三分之一，而且**消除了「该调哪个」这个决策**。模型不用选了，直接填参数。

但合并有它的账：参数一多，填错的概率就上来了。经验边界是**一个工具的参数不超过五六个，且这些参数描述的是同一件事**。把 `get_order` 和 `refund_order` 合并成 `do_order_thing(action=...)` 就是灾难——一个只读一个写入，权限边界都没了。

**删掉给模型看的调试工具。** `list_all_orders`、`dump_schema`、`health_check` 这类工具的读者是你，不是模型。它们在你调试时有用，但每轮都在给模型增加一个干扰项。用一个开关控制它们的暴露，线上关掉。

**给描述瘦身。** 这是最便宜的优化，也是最容易忘的。`description` 该写的是三件事：**做什么、什么时候用、参数长什么样**。不该写的是「此函数用于……」这种客套、实现细节、「请注意本接口已废弃」。一条好描述通常三十到八十字：

```python
# 瘦身前（96 字，一半是废话）
"""此函数用于根据订单号查询订单的物流状态信息。
本接口会返回当前运输节点、承运商、预计送达时间等字段。
请注意：本接口仅支持已支付订单，未支付订单请使用 query_unpaid_order。
调用前请确保订单号格式正确，否则会返回错误。"""

# 瘦身后（41 字，全是模型需要的）
"""按订单号查物流状态，返回当前节点和预计送达时间。仅支持已支付订单。
订单号形如 A1024。"""
```

丢掉的三句里，「返回什么字段」是 schema 已经说过的，「订单号格式」保留下来了因为它是模型真正会填错的地方，「已废弃」应该直接删工具而不是写在描述里。

砍完通常能去掉三到五成的工具定义。**这一步不做，后面的中间件都是在给一个本可以更小的问题做优化。**

## 让每一轮只看见需要的工具

砍完之后还剩三十来个。这时候该上机制了。

下面三种办法解决的是同一个问题——**工具清单不必等于全部工具**——区别只在于「谁来挑」：

| 办法 | 谁挑 | 额外成本 | 适合 |
| --- | --- | --- | --- |
| 分组 | 人（提前划好域） | 可能多一轮 | 工具天然分域，边界清楚 |
| 检索 | 代码（按消息算相似度） | 一次 embedding 调用 | 工具多且域交叉 |
| 搜索 | 模型（自己发起查询） | 多一轮对话 | 工具数上百、用量长尾 |

三种办法共用同一个底座：把全部工具收进一个仓库，谁都不直接碰 `create_agent` 的工具列表。

```python
from langchain_core.tools import BaseTool


class ToolRegistry:
    """全量工具的仓库。它只负责按名字取工具，不关心「这一轮该给哪几个」。"""

    def __init__(self, tools: list[BaseTool], groups: dict[str, list[str]], core: list[str]):
        self._by_name = {t.name: t for t in tools}
        self.groups = groups          # {"orders": ["get_order", ...], ...}
        self.core = core              # 永远在线的几个工具

    def all(self) -> list[BaseTool]:
        return list(self._by_name.values())

    def select(self, names) -> list[BaseTool]:
        return [self._by_name[n] for n in dict.fromkeys(names) if n in self._by_name]

    def corpus(self) -> list[tuple[str, str]]:
        """检索用的语料：每个工具一段「名字 + 描述」。"""
        return [(n, f"{n} {t.description}") for n, t in self._by_name.items()]
```

`groups` 在自研工具时是业务域，接 MCP 时直接就是 server 名——这一点到后面那节会省掉一大段代码。`core` 是永远在线的三五个工具，比如查订单，因为几乎每个问题都要先定位到订单。

### 分组：先选类目，再展开

最土也最稳的一种。工具按域分成几组，模型先看到几个「类目工具」，选定之后，该类目下的具体工具才出现在下一轮请求里。

优势在于**分组边界是人定的，可解释、可审计**；劣势是模型得多走一步，而且如果它一开始就选错类目，后面全错。

![漏斗：四十七个工具约一万一千 token，按域分组后本回合十二个，按消息检索后只剩五个，最终每轮只绑定三到五个](/images/agent-tool-context/funnel.svg)

*图：每一层都在缩小候选集，最终绑定的那三五个才是真正进入请求的。*

类目工具本身也是工具，但它不查数据，只负责把清单展开：

```python
from langchain.tools import tool


def build_category_tools(registry: ToolRegistry, catalog: dict[str, str]):
    """把分组信息包成几个类目工具。catalog 是 {类目名: 一句话说明}。"""

    @tool
    def activate_category(category: str) -> str:
        """展开一个工具类目，下一轮就能看到该类目下的具体工具。

        可用类目：orders 订单、inventory 库存、logistics 物流、crm 客户、finance 财务。
        不确定选哪个时，看用户提到了哪个业务域。
        """
        if category not in catalog:
            return f"没有这个类目，可选：{', '.join(catalog)}"
        names = ", ".join(registry.groups.get(category, []))
        return f"已展开 {category}：{names}"

    return [activate_category]
```

中间件读一遍历史，看模型展开过哪些类目，再决定这一轮绑哪些工具：

```python
from langchain.agents.middleware import AgentMiddleware


class GroupMiddleware(AgentMiddleware):
    """模型调用 activate_category 之后，类目里的工具才进入下一轮请求。"""

    def __init__(self, registry: ToolRegistry, category_tools: list):
        self.registry = registry
        self.category_tools = category_tools

    def _active(self, state) -> list[str]:
        names = []
        for msg in state["messages"]:
            for call in getattr(msg, "tool_calls", None) or []:
                if call["name"] == "activate_category":
                    names.append(call["args"].get("category"))
        return [c for c in dict.fromkeys(names) if c in self.registry.groups]

    def wrap_model_call(self, request, handler):
        names = list(self.registry.core)
        for category in self._active(request.state):
            names += self.registry.groups[category]
        tools = self.registry.select(names) + self.category_tools
        return handler(request.override(tools=tools))


category_tools = build_category_tools(registry, CATALOG)   # CATALOG = {类目名: 说明}
agent = create_agent(
    model,
    tools=registry.all() + category_tools,                 # 全部注册，只收窄「让谁看见」
    middleware=[GroupMiddleware(registry, category_tools)],
)
```

两个细节值得注意：

- **全部工具都要注册进 `create_agent`，收窄发生在 `override` 那一刻。** 如果中间件塞进一个没注册过的工具，`create_agent` 会在运行时抛 `ValueError`——它得能执行这个工具，才敢让模型看见它。
- `_active` 是从消息历史里推出来的，没有额外的状态。好处是存进 checkpointer、多进程重启都不会丢；坏处是历史越长扫得越慢。工具上千个的时候，换成自定义 `state_schema` 里的一个集合更合适。

### 检索：按这条消息挑工具

分组的前提是工具天然分域。但真实系统里经常不是——「客户催单」可能要同时碰订单、物流、客服三个域。这时候让人来划组就是在猜。

检索的做法是把每个工具的「名字 + 描述」当成一段文档，建一个向量索引；每轮拿用户消息去查 top-k，只把这几件工具绑上去。

关键在于**它是个纯排序问题，没有魔法**——四十七个工具就是一张 47×1536 的矩阵，用 `numpy` 算余弦相似度就是一次矩阵乘法。上千个工具再考虑向量库。

两个部分：一个索引，一个中间件。

```python
import numpy as np
from langchain_openai import OpenAIEmbeddings


class ToolRetriever:
    """把工具描述当文档，按消息算 top-k。没有向量库，就是一次矩阵乘法。"""

    def __init__(self, registry: ToolRegistry, embedder, k: int = 5, threshold: float = 0.25):
        self.registry, self.embedder = registry, embedder
        self.k, self.threshold = k, threshold
        self.names, docs = zip(*registry.corpus())
        m = np.array(embedder.embed_documents(list(docs)))
        self.matrix = m / np.linalg.norm(m, axis=1, keepdims=True)   # 归一化后，点积就是余弦

    def search(self, query: str) -> list[str]:
        q = np.array(self.embedder.embed_query(query))
        q = q / np.linalg.norm(q)
        scores = self.matrix @ q
        order = scores.argsort()[::-1][: self.k]
        return [self.names[i] for i in order if scores[i] >= self.threshold]
```

```python
class RetrievalMiddleware(AgentMiddleware):
    """按回合检索：同一条用户消息只查一次，这一回合的每一轮都复用。"""

    def __init__(self, registry: ToolRegistry, retriever: ToolRetriever):
        self.registry, self.retriever = registry, retriever
        self._cache: dict[str, list[str]] = {}     # 生产环境换成带上限的 LRU

    def _turn_query(self, state) -> str:
        for msg in reversed(state["messages"]):
            if isinstance(msg, HumanMessage):
                return msg.text
        return ""

    def _used_this_turn(self, state) -> list[str]:
        messages = state["messages"]
        start = max((i for i, m in enumerate(messages) if isinstance(m, HumanMessage)), default=0)
        return [c["name"] for m in messages[start:]
                for c in (getattr(m, "tool_calls", None) or [])]

    def wrap_model_call(self, request, handler):
        query = self._turn_query(request.state)
        if query not in self._cache:                        # 一条消息只嵌入一次
            self._cache[query] = self.retriever.search(query)
        names = list(self.registry.core) + self._cache[query] + self._used_this_turn(request.state)
        return handler(request.override(tools=self.registry.select(names)))


retriever = ToolRetriever(registry, OpenAIEmbeddings(model="text-embedding-3-small"))
agent = create_agent(model, tools=registry.all(),
                     middleware=[RetrievalMiddleware(registry, retriever)])
```

`names` 那一行是并集，不是替换：核心白名单 + 检索结果 + 本回合已经用过的工具。这三个来源缺一个，模型都会在某个时刻发现自己「手被绑住了」。

有两个坑必须提前说：

**坑一：检索只看得到「字面」。** 用户说「跟上次那个一样」，消息里没有任何工具关键词，检索结果基本是随机的。所以检索必须是**加法的**——一个永远在线的核心工具白名单（比如 `get_order`、`search`），加上上一轮实际调用过的工具（sticky，粘住不丢），最后才是检索出来的 top-k。三者的并集才是候选集。

**坑二：每轮重新检索，会让工具列表抖动。** 第 3 轮有 `get_order`，第 4 轮没有，模型正在推进的多步任务会断。解决办法是**按回合检索而不是按轮次**：一条用户消息进来检索一次，这一回合内的所有 Agent 循环复用同一份候选集。

### 搜索：让模型自己去找

前两种都是「替模型选」。还有第三种：**什么都不预置，给模型一个 `search_tools`，它需要的时候自己查**。

这就是渐进式披露（progressive disclosure）：初始只给五六个核心工具，模型发现不够用，先调 `search_tools("查询发票状态")`，拿到工具名和一句摘要，下一轮这些工具的完整 schema 才被注入。

好处是**真正意义上的按需**——长尾工具在绝大多数会话里永远不进上下文。坏处是多了一轮往返，而且模型得先意识到「我需要一个我没有的工具」，这个自我认知不是所有任务都可靠。

好处是**真正意义上的按需**——长尾工具在绝大多数会话里永远不进上下文。坏处是多了一轮往返，而且模型得先意识到「我需要一个我没有的工具」，这个自我认知不是所有任务都可靠。

```python
import json


def build_search_tool(registry: ToolRegistry, retriever: ToolRetriever):
    @tool
    def search_tools(query: str) -> str:
        """现有工具不够用时，用它搜索工具。用一句话描述你要做的事，别只写关键词。

        返回匹配到的工具名，下一轮这些工具会出现在你的可用工具列表里。
        """
        matched = retriever.search(query)
        return json.dumps({"matched": matched}, ensure_ascii=False)

    return search_tools


class ToolSearchMiddleware(AgentMiddleware):
    """模型搜过什么，下一轮就带上什么。搜索结果是粘性的，整段会话有效。"""

    def __init__(self, registry: ToolRegistry, search_tool):
        self.registry, self.search_tool = registry, search_tool

    def _loaded(self, state) -> list[str]:
        pending, names = set(), []
        for msg in state["messages"]:
            for call in getattr(msg, "tool_calls", None) or []:
                if call["name"] == "search_tools":
                    pending.add(call["id"])              # 记下这次调用的 id
            if isinstance(msg, ToolMessage) and msg.tool_call_id in pending:
                names += json.loads(msg.content)["matched"]
        return names

    def wrap_model_call(self, request, handler):
        names = list(self.registry.core) + self._loaded(request.state)
        return handler(request.override(tools=self.registry.select(names) + [self.search_tool]))
```

`_loaded` 里绕了一圈 `pending`，是因为 `ToolMessage` 不一定带 `name` 字段，但一定带 `tool_call_id`。拿 id 去对发起它的那次调用，比猜 `name` 可靠。

注意 `search_tools` 的描述要写清楚「什么时候用」——它是整个机制里唯一一个模型必须主动调用的工具，描述写含糊，模型就永远想不起来搜。

### 三种办法的共同底座

上面三段代码看着是三套东西，其实只差「选子集」那一个函数：

```python
class ScopedToolsMiddleware(AgentMiddleware):
    """三种策略的公共骨架：唯一需要替换的是 pick()。"""

    def __init__(self, registry: ToolRegistry, pick):
        self.registry = registry
        self.pick = pick                                  # (request) -> list[str]

    def wrap_model_call(self, request, handler):
        return handler(request.override(tools=self.registry.select(self.pick(request))))
```

三种策略就是三个不同的 `pick`。选哪个不是技术偏好问题，取决于你的工具是不是天然分域：

| 策略 | 每次请求多花 | 哪里最容易省过头 |
| --- | --- | --- |
| 分组 | 切换类目那轮的一次工具调用 | 类目必须覆盖全部工具，漏一个就是黑洞 |
| 检索 | 每条用户消息一次 embedding | 白名单和 sticky，漏了模型会「手被绑住」 |
| 搜索 | 通常多一整轮对话 | `search_tools` 的描述，写含糊就永远不被调用 |

> [!NOTE]
> 几个只有 LangChain 1.x 才会遇到的坑，都是写这几段代码时踩出来的：
>
> - `StructuredTool` 不在 `langchain.tools` 里，`from langchain.tools import StructuredTool` 会报 `ImportError`，要从 `langchain_core.tools` 导入。
> - 中间件里塞一个没注册进 `create_agent(tools=...)` 的工具，会在运行时抛 `ValueError: Middleware added tools that the agent doesn't know how to execute`。所以这里的做法是**全部注册、只收窄可见性**。
> - `MultiServerMCPClient` 从 0.1 起不再是上下文管理器，`async with` 会直接抛异常，正确写法是普通构造 + `await get_tools()`。
> - `wrap_model_call` 拿到的 `ModelRequest` 里，改字段要走 `request.override(...)`，直接赋值会触发 `DeprecationWarning`；返回值 `ModelResponse` 的内容字段是 `.result`。
> - `langchain_core` 自带的几个假模型都**没有**实现 `bind_tools`，离线测试需要自己子类化补一个。这个坑很隐蔽：报错栈会指向 `BaseChatModel.bind_tools`，而不是你的假模型。

## 把工具关进子 Agent

前面三种都在同一个上下文里做减法。还有一种更彻底的做法：**让主 Agent 根本看不见这些工具**。

主 Agent 只挂几个「专家」工具，比如 `inventory_expert`。它一调用，背后起一个独立的 Agent，那个 Agent 有自己的工具集、自己的系统提示词、自己的消息列表。它跑完，只把最后那句结论递回来。

![子 Agent 隔离：主 Agent 只看见一句结论，中间那十几次查询、报错和重试都留在子 Agent 自己的上下文里](/images/agent-tool-context/isolation.svg)

*图：上下文的边界画在哪里，决定了主 Agent 要背多少东西。*

```python
from langchain.agents import create_agent
from langchain.tools import tool


def make_expert(name: str, tools: list, system_prompt: str, model):
    """把一个小 Agent 包成一个工具。"""

    sub = create_agent(model, tools=tools, system_prompt=system_prompt)

    @tool(name, description=f"把问题转给 {name}，返回一句结论。只在需要该领域数据时调用。")
    def ask(question: str) -> str:
        """向领域专家提问。问句要自带上下文，对方看不到你和用户的对话。"""
        result = sub.invoke(
            {"messages": [{"role": "user", "content": question}]},
            config={"recursion_limit": 12},
        )
        return result["messages"][-1].content

    return ask


inventory_expert = make_expert(
    "inventory_expert",
    registry.select(registry.groups["inventory"]),
    "你是库存专家。只回答库存问题，查不到就说查不到。",
    model,
)

agent = create_agent(model, tools=[inventory_expert], system_prompt="你是客服助手……")
```

主 Agent 的工具清单里从此只有几个专家，没有一个是库存接口。那句 docstring 里「对方看不到你和用户的对话」不是注释，是**接口契约**：子 Agent 只收到你传的那句话，所以问题必须自带上下文，否则它会重新问一遍，或者干脆瞎猜。

子 Agent 最大的价值不是省 token，是**划边界**。主 Agent 的上下文里从头到尾只有一句「库存专家说 SKU-778 还剩 12 件」，那二十轮查询的中间结果、报错、重试，全留在子 Agent 自己的上下文里，主 Agent 一个字都看不到。

但要算清楚这笔账：**子 Agent 省的是主 Agent 的窗口，不一定是总 token。** 如果子 Agent 需要知道完整背景才能干活，你就要把那部分背景再喂它一遍，总账反而更贵。它真正适合的场景是「结论短、过程长、且过程可以扔掉」——查询、检索、跑代码。

代价也要说：调试变难。主 Agent 的日志里只有一个工具调用和一句结论，中间发生了什么要去子 Agent 的 trace 里翻。

## MCP 这一层怎么收敛

前面讲的都是 LangChain 侧。但四十七个工具里大部分是从 MCP server 来的，**源头不收敛，下游怎么优化都是在处理别人产生的问题**。

好消息是 MCP 给了天然的切分边界：**一个 server 就是一组工具**。而且这个边界是运维定的，不需要 embedding，不需要猜。

```python
from langchain_mcp_adapters.client import MultiServerMCPClient

CONNECTIONS = {
    "orders":    {"transport": "http", "url": "https://mcp.internal/orders"},
    "inventory": {"transport": "http", "url": "https://mcp.internal/inventory"},
    "logistics": {"transport": "http", "url": "https://mcp.internal/logistics"},
    "crm":       {"transport": "http", "url": "https://mcp.internal/crm"},
    "finance":   {"transport": "http", "url": "https://mcp.internal/finance"},
}


async def build_registry(servers: list[str]) -> ToolRegistry:
    """只连这次要用的 server，并按 server 分组。"""
    client = MultiServerMCPClient(CONNECTIONS, tool_name_prefix=True)
    groups, all_tools = {}, []
    for server in servers:
        tools = await client.get_tools(server_name=server)   # 连上、列工具、断开
        groups[server] = [t.name for t in tools]             # 组名就是 server 名
        all_tools += tools
    return ToolRegistry(all_tools, groups, core=["orders_get_order"])
```

`tool_name_prefix=True` 会让工具名带上 server 前缀（`orders_get_order`），避免五个 server 各有一个 `get` 撞在一起。它是客户端级别的开关，不能按 server 单独设置——真要按 server 控制，得用底层的 `load_mcp_tools(session, server_name=..., tool_name_prefix=True)`。

建出来的 `groups` 直接喂给前面的「分组」中间件，一行都不用改。这就是为什么说分组最稳：**分组的边界不需要你发明，运维在配 server 的时候已经画好了。**

三件事按收益排序：

**一、不该挂的 server 别挂。** 一个只负责客服问答的 Agent，不需要财务的写入接口。这是最低成本、最高收益的一步——不是所有工具都该给同一个 Agent。

**二、按 server 分组，而不是按工具分组。** 一个任务通常只涉及一两个 server，把 server 名当作上面「分组」策略的组名，代码几乎不用改。

**三、懒连接。** MCP server 的连接是有成本的（进程启动、握手、`tools/list` 往返）。几十个 server 全量连上再列工具，启动就会慢。按需连接、连上之后缓存工具清单，是 MCP 场景特有的优化。

> [!NOTE]
> 有一条安全边界值得单独提：**只读 server 和写入 server 不要挂在同一个 Agent 上。** 提示注入的防线从来不在提示词里，在权限里。财务的 `create_invoice` 和查询类工具放在一起，就意味着一条被注入的用户消息有机会触发写操作。

## 别只盯着工具：结果也要压缩

前面所有篇幅都在说「工具定义」，但上下文里还有另一块增长速度更快的东西：**工具结果**。

一次 `fetch_page` 返回四万字，粘在历史里，之后每一轮都重发一次。四轮之后，这份结果已经被发了五遍。工具定义是固定的开销，工具结果是**复利**的开销。

两个层次的处理，都在工具执行的出口上做：

**截断。** 超过阈值的结果保留头尾、中间省略。注意**必须明确告诉模型「已截断」**，否则它会以为拿到了全文，基于残缺内容下结论——这比报错更危险。

```python
from langchain.agents.middleware import wrap_tool_call
from langchain_core.messages import ToolMessage

MAX_CHARS = 4000


@wrap_tool_call
def truncate_tool_output(request, handler):
    result = handler(request)
    if isinstance(result, ToolMessage) and isinstance(result.content, str):
        if len(result.content) > MAX_CHARS:
            head, tail = result.content[:3000], result.content[-800:]
            omitted = len(result.content) - len(head) - len(tail)
            return result.model_copy(update={
                "content": f"{head}\n\n…[已截断 {omitted} 字符]…\n\n{tail}",
            })
    return result
```

头三千、尾八百，是因为工具输出常常是「开头一个表头 + 结尾一段结论」，中间那坨才是可以丢的。这个比例因工具而异，但**留下结尾比留下开头更重要**——模型的结论往往取最后几段。

**落盘 + 回传引用。** 截断会丢信息。更好的做法是大结果写进临时文件，只回传一句摘要加路径，再给一个按行读取的工具，模型需要细节时自己去读。这是编码类 Agent 的常用套路：不在上下文里放全文，放一个「句柄」。

```python
import pathlib
import tempfile

BASE = pathlib.Path(tempfile.gettempdir()) / "tool-outputs"
BASE.mkdir(exist_ok=True)


@wrap_tool_call
def offload_large_output(request, handler):
    result = handler(request)
    if not isinstance(result.content, str) or len(result.content) <= MAX_CHARS:
        return result

    path = BASE / f"{request.tool_call['id']}.txt"
    path.write_text(result.content, encoding="utf-8")
    preview = "\n".join(result.content.splitlines()[:20])
    return result.model_copy(update={"content": (
        f"结果共 {len(result.content)} 字符，已存到 {path}。前 20 行：\n{preview}\n"
        f"需要更多内容时调用 read_lines(path, start, end)。"
    )})


@tool
def read_lines(path: str, start: int = 1, end: int = 200) -> str:
    """按行读取之前落盘的大结果。path 由工具结果的提示给出，行号从 1 开始。"""
    target = pathlib.Path(path).resolve()
    if BASE.resolve() not in target.parents:          # 路径来自模型，不可信
        return "拒绝读取：只能读工具自己落盘的目录"
    lines = target.read_text(encoding="utf-8", errors="replace").splitlines()
    return "\n".join(lines[max(start - 1, 0):end])
```

最后那个 `if` 不是防御性编程，是必须的：**`path` 是模型填的参数，和用户消息一样属于不可信输入。**少了这一行，模型就有机会被一句话诱导去读 `/etc/passwd` 或者你的 `.env`，而你的 Agent 会老老实实把内容读进上下文。

## 一笔反直觉的账：prompt caching

到这儿你应该已经想动手了。先等一下，把账的另一半算完。

前面所有的方案都在减少 `tools` 的 token。但**主流模型 API 都有前缀缓存**：如果一次请求的**开头部分**和上一次完全一致，那部分按缓存价计费——便宜的厂商只收正常输入的十分之一，贵的也要收一半；写入缓存时略贵于原价。

而 `tools` 恰好排在请求的最前面，内容又长期不变。也就是说：

**那一万一千 token 的工具定义，命中时可能只按一两千 token 计费。**

现在再看动态改工具列表的方案。检索、搜索、分组，每一轮都会让 `tools` 变化——**缓存从第一个字节就断了**，后面所有内容全部按全价计。你省下九千多 token 的输入，打掉了一次可能覆盖系统提示词加全部历史的缓存命中。

省下的 token 和打掉的缓存，哪个大，取决于你的会话有多长。一轮就结束的任务，本来也命中不了什么；聊了二十轮才来干活的会话，前半段的历史全被这一次改动带走了。

所以判断标准不是「工具定义占多少 token」，而是**「工具定义的变化频率」**：

| 情况 | 缓存状态 | 结论 |
| --- | --- | --- |
| 工具固定，会话多轮 | 每轮命中 | 动态方案要非常克制 |
| 工具固定，单轮任务 | 缓存本来也不命中 | 省钱是真的省 |
| 每轮检索变化 | 基本不命中 | 省 token 划算，但别指望缓存 |
| 一回合内固定、跨回合变化 | 回合内命中 | **最理想，优先按回合切** |

这也解释了为什么检索那一节坚持「按回合而不是按轮次」——不只是为了不打断多步任务，**也是为了保住回合内的缓存命中**。

> [!NOTE]
> 缓存还有时效。会话间隔超过几分钟，缓存就失效了：用户问一句、离开十分钟、再问一句，第一次请求几乎是全价。所以「工具定义被缓存了」这件事，在高频交互的场景里成立，在低频客服场景里往往不成立。**先看你的实际流量模式，再决定这个账怎么算。**

## 怎么选：一张决策表

把所有取舍收进一张表。按工具数量和场景对号入座，不必从第一层重新推一遍：

| 工具数 | 先做什么 | 再做什么 | 主要代价 |
| --- | --- | --- | --- |
| ≤ 10 | 什么都别做 | — | — |
| 10–20 | 瘦身描述、合并同质工具 | — | 无 |
| 20–35 | 合并后按域分组 | 一回合内固定候选集 | 可能多一轮 |
| 35–60 | 按回合检索 + 核心白名单 | 结果截断 | embedding 调用、缓存失效 |
| 60+ 或多域交叉 | 子 Agent 隔离 | 主 Agent 只留专家工具 | 调试难、总 token 可能上升 |
| 有写入权限 | 读写分离到不同 Agent | MCP 侧按 server 收紧 | 需要多部署一套 |

三条贯穿全表的判断：

1. **能砍就别机制。** 合并和瘦身不花任何运行时成本，收益却常常是最大的一块。
2. **先看流量模式再看 token。** 高频多轮的场景，缓存的价值可能超过动态方案省下的 token。
3. **候选集宁多勿少。** 少给一个工具，模型会用一个错误的工具凑合，而且不报错。检索的阈值宁可放宽——核心工具的召回率比精确率更值钱。

## 小结

- 工具定义每轮原样重发，是**固定开销**；工具结果是**复利开销**。两个都要管，别只盯一个。
- 工具太多不只是贵。候选集变大，选错的概率上升，而且错了不报错，只表现为「答得流畅但不是你要的」。
- 第一步永远是砍：合并同质工具、删掉调试工具、把描述压到三十到八十字。这一步不做，后面的中间件都在给一个本可以更小的问题做优化。
- 分组、检索、搜索解决的是同一个问题，区别只在「谁挑」。选哪一个取决于工具是否天然分域、是否有长尾。
- 检索必须按回合做，而且必须是加法：核心白名单 + 上轮用过 + top-k，三者取并集。
- 子 Agent 省的是主 Agent 的窗口，不一定是总 token。它买的是边界，不是折扣。
- MCP 侧的收敛最划算：server 就是天然的分组边界，不该挂的别挂，读写分开。
- 动态工具列表会击穿前缀缓存。省下的 token 和打掉的缓存，可能正好抵消——**先看你的工具列表变化频率，再决定值不值得。**
- 无论用哪种方案，模型看不见的工具它会用别的方式凑合。**收敛的目标不是「最少」，是「这一轮够用」。**
