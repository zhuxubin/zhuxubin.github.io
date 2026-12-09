---
title: LangGraph 基础概念全解：从状态图到串行、并行与多 Agent
description: 用一张共享状态图串起 LangGraph 的核心概念：State、Node、Edge、Reducer、条件分支、流式执行、Checkpointer、记忆、Interrupt、Subgraph、Send 与 Command，用三个核心代码案例对比串行 Agent、并行 Agent 和 Supervisor 多 Agent，并补充如何在 VSCode 中可视化与调试图结构。
date: 2026-12-09T09:00:00+08:00
tags: [LangGraph, Agent, LLM]
---

## LangGraph 到底解决什么问题

假设我们要做一个「输入主题，自动生成研究报告」的系统。最简单的办法是把主题交给大模型，一次生成全文。但真实需求通常没这么直：

- 先查资料，再写初稿，最后审核；
- 行业、竞品、风险分析互不依赖，希望同时执行；
- 审核不通过时要退回重写，而不是直接结束；
- 人工审批后继续执行，服务重启也不能丢失进度；
- 下一轮对话还要记得上一轮已经做过什么。

这些需求的重点已经不是「怎么提示模型」，而是**怎么控制一组模型调用和普通程序的执行过程**。LangGraph 就是用来解决这个问题的编排框架和运行时。

它把应用表示成一张图：

- **State** 保存当前任务的数据；
- **Node** 完成一步工作；
- **Edge** 决定下一步去哪里；
- 每次节点返回一部分状态更新，运行时合并更新，再继续执行。

```text
输入
  │
  ▼
┌─────────────── Shared State ───────────────┐
│ 主题、消息、资料、初稿、审核结果、执行次数 │
└─────────────────────────────────────────────┘
  │                  ▲
  ▼                  │ 返回部分更新
Node：调用模型 / 执行工具 / 运行普通 Python
  │
  ▼
Edge：固定走向、条件分支、并行分支或循环
```

LangGraph 本身不是大模型，也不要求必须使用 LangChain。它负责的是**状态、控制流和持久化执行**；模型和工具可以使用 LangChain 集成，也可以是你已有的 Python 函数。

还要先分清两个经常混用的词：

- **工作流（workflow）**：执行路径主要由开发者预先规定。
- **Agent**：模型根据当前状态动态决定下一步做什么，例如选择工具、调用次数和结束时机。

因此，「三个模型按固定顺序调用」严格说是串行工作流，不会因为每个节点都叫 Agent 就自动变成自主 Agent。LangGraph 可以同时承载这两类逻辑。

## 最小图：State、Node、Edge 和 Compile

先看一个完全不调用模型的例子：

```python
from typing_extensions import TypedDict
from langgraph.graph import StateGraph, START, END

class State(TypedDict):
    text: str

def add_exclamation(state: State) -> dict:
    return {"text": state["text"] + "!"}

builder = StateGraph(State)
builder.add_node("add_exclamation", add_exclamation)
builder.add_edge(START, "add_exclamation")
builder.add_edge("add_exclamation", END)

app = builder.compile()
result = app.invoke({"text": "hello"})
print(result)  # {"text": "hello!"}
```

这段代码包含了 LangGraph 最重要的使用顺序：

1. 定义状态结构；
2. 添加节点；
3. 用边连接节点；
4. 调用 `compile()` 得到可执行图；
5. 用 `invoke()` 传入初始状态并执行。

`START` 和 `END` 是虚拟边界，不是业务节点。`START` 表示输入从哪里进入，`END` 表示一条执行路径在哪里结束。

节点返回的也不是「下一个节点」，而是**状态更新**。普通情况下，控制流由边负责，职责因此很清楚：

> 节点负责做事，边负责决定接下来做什么。

## State：整张图共享的状态快照

### State Schema

State 是某一时刻的应用数据快照。状态里的每个字段都可以看成一个独立的**通道（channel）**，通道保存值，也决定如何合并节点写入的更新。

Python 中常用的状态定义方式有三种：

| 方式 | 适合场景 |
| --- | --- |
| `TypedDict` | 最常见，轻量，适合大多数图 |
| `dataclass` | 需要方便地声明默认值 |
| Pydantic `BaseModel` | 需要在边界进行数据验证 |

多数示例使用 `TypedDict` 就够了。节点通常只返回需要更新的字段，而不是把完整 State 原样返回：

```python
class State(TypedDict):
    topic: str
    research: str
    draft: str

def research_node(state: State) -> dict:
    return {"research": f"关于 {state['topic']} 的资料"}
```

假设旧状态是：

```python
{"topic": "LangGraph", "research": "", "draft": ""}
```

节点只返回：

```python
{"research": "关于 LangGraph 的资料"}
```

合并后，`topic` 和 `draft` 保持不变，`research` 被更新。

### 默认更新是覆盖，不是追加

没有配置 Reducer 时，状态字段采用「后写入的值覆盖旧值」的规则：

```python
class State(TypedDict):
    draft: str
    notes: list[str]
```

如果节点返回 `{"notes": ["新结论"]}`，原来的 `notes` 列表会被替换，不会自动追加。这一点在循环和并行分支里尤其重要。

### Reducer：定义状态如何合并

Reducer 是一个接收「旧值」和「本次更新」并返回「新值」的函数：

```text
new_value = reducer(current_value, node_update)
```

用 `Annotated` 可以把 Reducer 绑定到状态字段：

```python
import operator
from typing import Annotated
from typing_extensions import TypedDict

class State(TypedDict):
    findings: Annotated[list[str], operator.add]
```

如果旧值是 `["行业分析"]`，节点返回 `{"findings": ["竞品分析"]}`，合并结果就是：

```python
{"findings": ["行业分析", "竞品分析"]}
```

Reducer 不只是「让列表能够追加」，它更是**多个节点写同一个字段时的合并协议**。并行案例会重点用到它。

### 消息状态：`add_messages` 与 `MessagesState`

对话应用通常把消息历史放进 State：

```python
from typing import Annotated
from typing_extensions import TypedDict
from langchain.messages import AnyMessage
from langgraph.graph.message import add_messages

class State(TypedDict):
    messages: Annotated[list[AnyMessage], add_messages]
```

`add_messages` 比简单的 `operator.add` 更适合消息历史，因为它不仅能追加消息，还能：

- 把常见的字典消息格式转换为 LangChain 消息对象；
- 按消息 ID 更新已有消息，而不是永远重复追加。

如果状态里只需要消息字段，可以直接使用预定义的 `MessagesState`；需要其他字段时再继承它：

```python
from langgraph.graph import MessagesState

class State(MessagesState):
    research: str
    draft: str
```

此时 `messages` 字段及其 `add_messages` Reducer 已经定义好了。

### 输入、输出和内部状态可以不同

默认情况下，图的输入、输出和内部节点共用同一个 State Schema。需要收紧接口时，也可以分别定义：

- **输入 Schema**：调用者必须提供什么；
- **输出 Schema**：最终向调用者返回什么；
- **内部 State**：节点之间共享但不必暴露的数据。

例如，调用者只传 `question`，最终只返回 `answer`，中间的检索文档和重试次数留在内部状态里。这样可以把图的公共接口和内部实现分开。

## Node：图的执行单元

节点可以是同步或异步函数。最常见的形式是接收 State，返回部分状态更新：

```python
def node(state: State) -> dict:
    result = do_something(state["topic"])
    return {"research": result}
```

节点里可以执行任何普通代码：

- 调用大模型；
- 调用搜索、数据库或内部 API；
- 执行数据清洗和规则判断；
- 调用另一张子图；
- 暂停并等待人工输入。

设计节点时有三个实用原则。

**第一，优先返回更新，不要直接原地修改 State。** 把状态变化交给 LangGraph 的通道和 Reducer 处理，执行、观测和恢复才有一致语义。

**第二，一个节点应该是一个合理的恢复边界。** 不需要把每一行 Python 都拆成节点；但如果某一步需要独立重试、暂停、路由或检查状态，就适合成为节点。

**第三，外部副作用要尽量幂等。** 启用持久化后，节点可能因中断恢复或失败重试而从头重新执行。重复发送邮件、重复扣款、重复创建订单都不能只靠「这次应该不会重跑」来避免，应该使用幂等键、upsert 或执行前检查。

## Edge：固定分支、条件分支、并行与循环

### 固定边

固定边表示无条件执行：

```python
builder.add_edge("research", "write")
builder.add_edge("write", "review")
```

对应路径是：

```text
research → write → review
```

### 条件边

条件边通过路由函数读取最新状态，返回下一个节点名或 `END`：

```python
def review_route(state: State) -> str:
    if state["approved"]:
        return END
    return "write" if state["rounds"] < 3 else END

builder.add_conditional_edges("review", review_route)
```

这就能表达一个带出口的审核循环：

```text
                ┌──────── 未通过且未超次数 ────────┐
                ▼                                  │
write → review ─┤                                  │
                └──────── 通过或达到上限 → END     │
```

路由函数只负责选择路径，不直接修改状态。若同一个函数既要更新状态又要决定目的地，可以使用后文的 `Command`。

### 并行边

一个节点有多条固定出边时，这些目的地会在下一个执行阶段被激活：

```python
builder.add_edge(START, "industry")
builder.add_edge(START, "competitor")
builder.add_edge(START, "risk")
```

```text
        ┌→ industry ────┐
START ──┼→ competitor ──┼→ summarize → END
        └→ risk ────────┘
```

这里的「并行」是图执行语义，不应理解为每个节点必然独占一个操作系统线程。同步、异步、运行时资源和具体任务都会影响实际调度；对业务代码来说，应该假设这些分支**互不等待、完成顺序不可依赖**。

### Super-step：理解执行顺序的最小单位

LangGraph 按离散的 **super-step** 推进图：

- 同一阶段可以并行执行的节点属于一个 super-step；
- 串行节点处于不同的 super-step；
- 一个阶段完成后，节点写入的状态更新被合并，随后激活下一批节点；
- 没有待执行节点和待传递消息时，图结束。

所以并行分支的汇总节点必须等它依赖的上游分支完成后再读取结果，而汇总字段如何合并，则由 Reducer 决定。

## Compile、Invoke 与 Stream

`compile()` 把图定义变成可执行对象，也是附加 Checkpointer、Store 等运行能力的位置：

```python
app = builder.compile(
    checkpointer=checkpointer,
    store=store,
)
```

常用执行方式如下：

| 方法 | 用途 |
| --- | --- |
| `invoke()` | 同步执行并返回最终结果 |
| `ainvoke()` | 异步执行并返回最终结果 |
| `stream()` | 同步逐步读取执行输出 |
| `astream()` | 异步逐步读取执行输出 |

`stream_mode` 决定流里出现什么：

| 模式 | 输出内容 |
| --- | --- |
| `values` | 每一步之后的完整状态 |
| `updates` | 每一步产生的状态增量，带节点名 |
| `messages` | 模型 token 或消息片段及元数据 |
| `custom` | 节点主动写出的自定义进度 |
| `checkpoints` | Checkpoint 事件，需要 Checkpointer |
| `tasks` | 任务开始、结束、结果和错误事件 |
| `debug` | 更详细的调试事件 |

例如观察每个节点写了什么：

```python
for chunk in app.stream({"topic": "LangGraph"}, stream_mode="updates"):
    print(chunk)
```

典型输出形如：

```python
{"research": {"research": "..."}}
{"write": {"draft": "..."}}
{"review": {"final_report": "..."}}
```

前端只需要渲染模型 token 时使用 `messages`；需要展示「正在检索、正在写作、正在审核」时，`updates` 或 `custom` 往往更合适。`values` 每一步都发送完整状态，状态较大时要考虑传输成本。

## 工具调用、ToolNode 与预构建 Agent

一个典型的工具调用 Agent 是下面的循环：

```text
模型 → 是否请求工具？
          ├─ 是：执行工具 → 把 ToolMessage 放回消息历史 → 再调用模型
          └─ 否：输出最终回答 → END
```

LangGraph 提供两个常见预构建组件：

- **`ToolNode`**：根据模型消息中的 tool calls 执行工具，并把工具结果写回消息状态；
- **`tools_condition`**：根据最新模型消息判断是否还有工具调用，决定进入工具节点还是结束。

手写图时，核心连接方式通常是：

```python
from langgraph.prebuilt import ToolNode, tools_condition

builder.add_node("model", call_model_with_tools)
builder.add_node("tools", ToolNode([search]))
builder.add_conditional_edges("model", tools_condition)
builder.add_edge("tools", "model")
```

如果不需要自定义控制流，可以直接使用建立在 LangGraph 之上的 LangChain Agent 接口：

```python
from langchain.agents import create_agent

agent = create_agent(
    model=model,
    tools=[search],
    system_prompt="先检索，再根据证据回答。",
)

result = agent.invoke({
    "messages": [{"role": "user", "content": "LangGraph 的 State 是什么？"}]
})
```

旧资料中经常出现的 `langgraph.prebuilt.create_react_agent` 也是预构建 ReAct Agent 入口。新代码如果只需要标准 Agent 循环，可以优先评估 LangChain 的 `create_agent`；如果需要明确控制每个节点、分支和状态字段，再使用 `StateGraph` 和 `ToolNode` 自己编排。

## Checkpointer、Thread 与持久化执行

### Checkpointer 保存什么

**Checkpointer** 在 super-step 边界保存图状态快照，形成一系列 **Checkpoint**。它使图具备以下能力：

- 同一对话继续执行；
- 失败后从未完成的位置恢复；
- 人工中断后恢复；
- 查看历史状态和执行路径；
- 从某个历史 Checkpoint 重放，也就是 time travel。

最简配置如下：

```python
from langgraph.checkpoint.memory import InMemorySaver

checkpointer = InMemorySaver()
app = builder.compile(checkpointer=checkpointer)

config = {"configurable": {"thread_id": "conversation-42"}}

app.invoke(
    {"messages": [{"role": "user", "content": "我叫小王"}]},
    config=config,
)
app.invoke(
    {"messages": [{"role": "user", "content": "我叫什么？"}]},
    config=config,
)
```

`thread_id` 用来标识一条独立的持久化执行线索。可以把它理解成「这场对话或这次长任务的存档编号」：

- 使用同一个 `thread_id` 提交普通新输入，会在已保存状态上开始新一轮图执行；
- 换一个新的 `thread_id`，会得到一条独立状态线；
- 出错后使用 `invoke(None, config)`，可以从未完成位置继续；
- 回答 `interrupt()` 时则使用 `Command(resume=...)`，不能随便用普通输入替代。

`InMemorySaver` 只适合开发和测试，因为进程重启后数据就丢失。生产环境应使用数据库-backed Checkpointer，并考虑历史 Checkpoint 的保留和清理策略。

### 读取和修改状态

启用 Checkpointer 后，可以检查当前状态：

```python
snapshot = app.get_state(config)
print(snapshot.values)  # 当前状态值
print(snapshot.next)    # 接下来要执行的节点
```

也可以读取历史：

```python
history = list(app.get_state_history(config))
```

`update_state()` 能显式修改某个 Checkpoint 的状态，常用于人工修正或调试。修改状态与恢复正常执行是两件事：前者改变存档数据，后者让图继续运行。

## 短期记忆、长期记忆与 Store

「有 Checkpointer」不等于「所有记忆问题都解决了」。LangGraph 把记忆分成两类：

| 能力 | 保存位置 | 作用范围 | 典型内容 |
| --- | --- | --- | --- |
| 短期记忆 | State + Checkpointer | 单个 thread | 当前对话、任务进度、中间结果 |
| 长期记忆 | Store | 跨 thread | 用户偏好、稳定事实、历史经验 |

例如，同一个用户开启全新会话后，原来的 `thread_id` 不会再带来旧消息，但 Store 中按 `user_id` 保存的「回答请使用中文」仍然可以读取。

Store 的核心概念是：

- **namespace**：数据的逻辑命名空间，例如 `("user-42", "preferences")`；
- **key**：命名空间内的数据标识；
- **value**：需要保存的 JSON 风格数据；
- `put()`、`get()`、`search()`：写入、按键读取和检索数据。

```python
from langgraph.store.memory import InMemoryStore

store = InMemoryStore()
namespace = ("user-42", "preferences")
store.put(namespace, "language", {"value": "zh-CN"})

app = builder.compile(
    checkpointer=checkpointer,
    store=store,
)
```

节点可以通过注入的 `Runtime` 访问 Store 和运行时上下文。`InMemoryStore` 同样只用于开发测试；生产环境需要持久化 Store。

另外，长期保存消息历史不代表应该把所有历史都塞给模型。**持久化多少**和**本轮给模型看多少**是两个问题。消息变长后仍需要裁剪、摘要或按需检索，否则成本、延迟和无关上下文都会增加。

## Interrupt 与人工介入

`interrupt()` 让图在节点内部暂停，把一份可序列化数据交给调用方，然后等待外部输入：

```python
from langgraph.types import interrupt, Command


def approval_node(state: State) -> dict:
    approved = interrupt({
        "question": "是否批准发布这份报告？",
        "draft": state["draft"],
    })
    return {"approved": approved}
```

使用它需要两个前提：

1. 图编译时配置了 Checkpointer；
2. 调用时提供 `thread_id`。

第一次执行到中断点：

```python
result = app.invoke(input_data, config=config)
# 默认 invoke 结果中的 __interrupt__ 包含中断信息
```

人工批准后，用同一个 `thread_id` 恢复：

```python
result = app.invoke(Command(resume=True), config=config)
```

`Command(resume=True)` 中的值会成为节点里 `interrupt()` 的返回值，于是 `approved` 得到 `True`，图继续执行。

这里最容易踩的坑是：**恢复时，包含 `interrupt()` 的节点会从函数开头重新执行，不是从暂停那一行直接继续。** 因此：

- `interrupt()` 之前的网络写入、发消息等副作用必须幂等；
- 不要在节点里随意调整多个 `interrupt()` 的顺序；
- 不要用宽泛的 `try/except` 吞掉中断控制流；
- 中断载荷和恢复值应保持简单、可序列化。

这也是 LangGraph 的人工介入比普通「等待用户输入」更强的地方：暂停的是一条可持久化、可恢复的执行过程，而不只是一个页面上的加载状态。

## Subgraph：把一张图当作另一个节点

当流程变复杂时，可以把独立能力封装成子图：

```python
subgraph = subgraph_builder.compile()
parent_builder.add_node("research_subgraph", subgraph)
```

父子图有两种典型连接方式：

| 情况 | 连接方式 |
| --- | --- |
| 父子图共享状态字段 | 把编译后的子图直接添加为节点 |
| 父子图状态结构不同 | 在普通节点里调用子图，手动转换输入和输出 |

子图适合：

- 复用一段完整流程；
- 隐藏内部节点和私有状态；
- 让不同专业 Agent 保持独立消息历史；
- 把一个复杂系统拆成可以独立测试的模块。

共享 State 很方便，但共享得越多，模块耦合越强。多 Agent 系统尤其要考虑：每个 Agent 到底需要完整公共消息历史，还是只需要一份明确的任务输入和结构化结果。

## Send：运行时才确定数量的动态并行

固定并行适合分支数量已知的场景：

```text
行业、竞品、风险，永远是三个分支
```

如果 Planner 运行时返回了 N 个报告章节，普通固定边无法提前写出 N 条连接。这时使用 `Send`：

```python
from langgraph.types import Send


def assign_workers(state: State):
    return [
        Send("section_writer", {"section": section})
        for section in state["sections"]
    ]

builder.add_conditional_edges("planner", assign_workers, ["section_writer"])
```

每个 `Send` 都会：

- 指定一个目标节点；
- 给这次节点调用传入一份独立输入；
- 让运行时按动态数量展开工作。

它常用于 map-reduce 或 orchestrator-worker：Planner 生成任务列表，Worker 分别处理，Reducer 合并结果，最后由汇总节点读取。

固定并行与 `Send` 的区别可以简单记成：

> 固定并行决定「去哪些节点」，`Send` 还决定「同一个节点要启动多少份、每份收到什么输入」。

## Command：同时更新状态和选择下一步

普通节点只返回状态更新，条件边函数只返回路由。如果「下一步去哪」和「状态更新」本来就是同一个决策，可以直接返回 `Command`：

```python
from typing import Literal
from langgraph.types import Command


def supervisor(state: State) -> Command[Literal["researcher", "writer"]]:
    if not state["research"]:
        return Command(
            update={"active_agent": "researcher"},
            goto="researcher",
        )
    return Command(
        update={"active_agent": "writer"},
        goto="writer",
    )
```

`Command` 的两个核心字段是：

- `update`：写回 State 的更新；
- `goto`：下一个节点，也可以是节点列表或 `END`。

它经常用于 Supervisor、多 Agent handoff 和工具内路由。`Command(resume=...)` 则是恢复 `interrupt()` 的另一种使用场景，不要把它和节点返回的 `Command(update=..., goto=...)` 混为一谈。

## 三个案例的公共模型入口

下面三个案例只保留核心代码。它们共用同一个模型初始化入口：

```python
from langchain.chat_models import init_chat_model
from langchain.messages import HumanMessage, SystemMessage

model = init_chat_model("openai:gpt-4.1-mini")  # 替换成你的模型标识


def ask(system: str, user: str) -> str:
    response = model.invoke([
        SystemMessage(content=system),
        HumanMessage(content=user),
    ])
    return response.content
```

实际运行时需要安装所选模型对应的 LangChain provider 包并配置密钥。这里不展开环境配置，把注意力放在图结构上。

## 案例一：串行 Agent——资料整理、写作、审核

### 场景与图结构

输入一个研究主题，固定执行三个角色：

1. 研究 Agent 整理资料；
2. 写作 Agent 根据资料生成初稿；
3. 审核 Agent 检查并输出修订后的最终报告。

```text
START → researcher → writer → reviewer → END
```

### 核心代码

```python
from typing_extensions import TypedDict
from langgraph.graph import StateGraph, START, END

class State(TypedDict):
    topic: str
    research: str
    draft: str
    final_report: str


def researcher(state: State) -> dict:
    result = ask(
        "你是研究 Agent，输出关键事实、数据和待核实点。",
        f"请整理这个主题的研究资料：{state['topic']}",
    )
    return {"research": result}


def writer(state: State) -> dict:
    result = ask(
        "你是写作 Agent，只能根据给定资料撰写报告。",
        f"主题：{state['topic']}\n\n资料：\n{state['research']}",
    )
    return {"draft": result}


def reviewer(state: State) -> dict:
    result = ask(
        "你是审核 Agent，修正事实表达和结构问题，输出完整终稿。",
        f"主题：{state['topic']}\n\n初稿：\n{state['draft']}",
    )
    return {"final_report": result}


builder = StateGraph(State)
builder.add_node("researcher", researcher)
builder.add_node("writer", writer)
builder.add_node("reviewer", reviewer)

builder.add_edge(START, "researcher")
builder.add_edge("researcher", "writer")
builder.add_edge("writer", "reviewer")
builder.add_edge("reviewer", END)

app = builder.compile()
result = app.invoke({"topic": "LangGraph 在企业知识库中的应用"})
print(result["final_report"])
```

### 这个案例说明了什么

每个节点只写自己负责的字段：

```text
researcher 写 research
writer     读 research，写 draft
reviewer   读 draft，写 final_report
```

执行路径完全由固定边决定，所以严格来说这是 **Prompt Chaining 串行工作流**。它的优点是稳定、容易测试、成本可预测；缺点是路径固定，审核不通过时不会自己决定是否重查资料或重写。需要这种能力时，应加入条件边和次数上限。

## 案例二：并行 Agent——三路分析后汇总

### 场景与图结构

行业分析、竞品分析和风险分析互不依赖，可以放在同一个并行阶段，最后由汇总节点生成报告：

```text
          ┌→ industry ────┐
START ────┼→ competitor ──┼→ summarize → END
          └→ risk ────────┘
```

三个分析节点都会写 `findings`，因此这个字段必须配置 Reducer。

### 核心代码

```python
import operator
from typing import Annotated
from typing_extensions import TypedDict
from langgraph.graph import StateGraph, START, END

class State(TypedDict):
    topic: str
    findings: Annotated[list[str], operator.add]
    final_report: str


def industry(state: State) -> dict:
    result = ask(
        "你是行业分析 Agent，分析规模、趋势和主要参与者。",
        state["topic"],
    )
    return {"findings": [f"【行业分析】\n{result}"]}


def competitor(state: State) -> dict:
    result = ask(
        "你是竞品分析 Agent，分析产品定位、优势和短板。",
        state["topic"],
    )
    return {"findings": [f"【竞品分析】\n{result}"]}


def risk(state: State) -> dict:
    result = ask(
        "你是风险分析 Agent，分析技术、合规和商业风险。",
        state["topic"],
    )
    return {"findings": [f"【风险分析】\n{result}"]}


def summarize(state: State) -> dict:
    result = ask(
        "你是报告总编，把三份分析整合为连贯报告，保留来源小标题。",
        "\n\n".join(state["findings"]),
    )
    return {"final_report": result}


builder = StateGraph(State)
builder.add_node("industry", industry)
builder.add_node("competitor", competitor)
builder.add_node("risk", risk)
builder.add_node("summarize", summarize)

builder.add_edge(START, "industry")
builder.add_edge(START, "competitor")
builder.add_edge(START, "risk")

builder.add_edge("industry", "summarize")
builder.add_edge("competitor", "summarize")
builder.add_edge("risk", "summarize")
builder.add_edge("summarize", END)

app = builder.compile()
result = app.invoke({"topic": "企业级 LangGraph 应用"})
print(result["final_report"])
```

### 并行时状态到底怎么处理

这是本案例最关键的部分。三个分支不能简单理解成「共同拿着一个 Python 字典随便改」，而应该理解成：

1. 每个分支基于当前状态执行自己的任务；
2. 每个节点返回独立的部分更新；
3. LangGraph 在阶段边界收集这些更新；
4. 各状态字段按照自己的 Reducer 合并更新；
5. 下游汇总节点读取合并后的状态。

本例的更新类似：

```python
{"findings": ["【行业分析】..."]}
{"findings": ["【竞品分析】..."]}
{"findings": ["【风险分析】..."]}
```

由于字段声明为：

```python
findings: Annotated[list[str], operator.add]
```

最终得到三份结果的列表，而不是相互覆盖。如果多个并行节点在没有 Reducer 的情况下同时写同一个字段，可能触发 `InvalidUpdateError`；即使字段各写各的，也不应该依赖分支完成顺序。

因此，并行状态设计有三条经验：

- 不同分支写不同字段时，可以使用默认覆盖语义；
- 多分支写同一结果集合时，必须明确 Reducer；
- 列表顺序有业务意义时，不要让下游依赖完成顺序，应附带任务 ID 或章节号再排序。

## 案例三：多 Agent——Supervisor 动态调度专业角色

### 场景与图结构

前两个案例的路径在写代码时已经确定。多 Agent 案例改为由 Supervisor 根据当前进展决定下一步：

- 没有资料时派给研究 Agent；
- 有资料后派给写作 Agent；
- 有初稿后派给审核 Agent；
- 审核意见要求修改时再次派给写作 Agent；
- 审核通过后结束。

```text
                       ┌→ researcher ─┐
                       │              │
START → Supervisor ────┼→ writer ─────┼→ 回到 Supervisor
                       │              │
                       └→ reviewer ───┘
                            │
                            └→ 完成后 END
```

这里的关键不是「节点更多」，而是**控制权在 Agent 之间转移**。Supervisor 不亲自完成所有工作，而是读取共享消息历史，选择下一个专业角色。

### 核心代码

```python
from typing import Literal
from pydantic import BaseModel
from langchain.messages import AIMessage, HumanMessage, SystemMessage
from langgraph.graph import StateGraph, MessagesState, START, END
from langgraph.types import Command

class State(MessagesState):
    steps: int

class Route(BaseModel):
    destination: Literal["researcher", "writer", "reviewer", "finish"]

router = model.with_structured_output(Route)


def supervisor(state: State) -> Command:
    if state["steps"] >= 8:
        return Command(goto=END)

    decision = router.invoke([
        SystemMessage(content="""你是报告项目 Supervisor。
根据消息历史选择下一个角色：
1. 缺少研究资料时选择 researcher；
2. 有资料但没有初稿，或审核要求修改时选择 writer；
3. 有初稿且尚未审核时选择 reviewer；
4. 审核已经通过并给出完整终稿时选择 finish。
不要重复选择已经完成且无必要的步骤。"""),
        *state["messages"],
    ])

    return Command(
        update={"steps": state["steps"] + 1},
        goto=END if decision.destination == "finish" else decision.destination,
    )


def run_worker(name: str, instruction: str, state: State) -> Command:
    response = model.invoke([
        SystemMessage(content=instruction),
        *state["messages"],
    ])
    return Command(
        update={"messages": [AIMessage(content=response.content, name=name)]},
        goto="supervisor",
    )


def researcher(state: State) -> Command:
    return run_worker(
        "researcher",
        "你是研究 Agent。整理关键资料、事实和待核实点，不写完整报告。",
        state,
    )


def writer(state: State) -> Command:
    return run_worker(
        "writer",
        "你是写作 Agent。根据资料写完整初稿；若有审核意见，修改后输出完整新稿。",
        state,
    )


def reviewer(state: State) -> Command:
    return run_worker(
        "reviewer",
        "你是审核 Agent。若需修改，列出明确意见；若通过，输出完整终稿并注明审核通过。",
        state,
    )


builder = StateGraph(State)
builder.add_node("supervisor", supervisor)
builder.add_node("researcher", researcher)
builder.add_node("writer", writer)
builder.add_node("reviewer", reviewer)
builder.add_edge(START, "supervisor")

app = builder.compile()
result = app.invoke({
    "messages": [HumanMessage(content="生成一份 LangGraph 企业应用研究报告")],
    "steps": 0,
})
print(result["messages"][-1].content)
```

### 这段代码里的多 Agent 机制

`MessagesState` 提供共享消息历史，所有角色都能看到此前的用户要求和 Agent 输出。每个 Worker 完成后做两件事：

```python
Command(
    update={"messages": [AIMessage(content="...", name="worker")]},
    goto="supervisor",
)
```

也就是先写入自己的工作结果，再把控制权交还 Supervisor。Supervisor 使用结构化输出限制路由结果，避免模型返回一个根本不存在的节点名：

```python
class Route(BaseModel):
    destination: Literal["researcher", "writer", "reviewer", "finish"]
```

`steps` 是独立于模型判断的安全上限。即使 Supervisor 一直选择「再研究一次」或「再改一版」，图也不会无限循环。

这个示例为了让核心机制集中，所有角色共享消息历史。生产系统还应考虑：

- 是否只向 Worker 提供任务摘要，避免无关上下文干扰；
- 是否使用 Subgraph 隔离每个 Agent 的私有状态；
- 是否把研究资料、初稿和审核结论改成结构化字段；
- 是否加入 Checkpointer，让长任务可以恢复；
- 是否需要人工批准后才能结束或执行外部操作。

## 三种编排方式怎么选

| 维度 | 串行 | 并行 | Supervisor 多 Agent |
| --- | --- | --- | --- |
| 控制流 | 开发者固定 | 开发者固定分支 | 模型或规则动态选择 |
| 核心收益 | 稳定、易测、步骤清晰 | 缩短独立任务的总延迟 | 角色分工和动态协作 |
| 状态重点 | 上游字段传给下游 | Reducer 合并并发更新 | 消息、任务与控制权交接 |
| 主要代价 | 不能随机应变 | 合并、错误处理和顺序更复杂 | 路由成本、循环风险、上下文膨胀 |
| 适合场景 | 固定生产流程 | 独立分析、批量章节、多路检索 | 路径难以提前穷举的复杂任务 |

不要从「我想做最复杂的架构」出发，而要从任务本身出发：

1. 路径固定，就用串行工作流；
2. 子任务独立，就加并行；
3. 只需要模型自主选工具，单 Agent 通常已经足够；
4. 不同角色确实需要不同上下文、工具和控制权时，再引入多 Agent。

多 Agent 不是并行执行的同义词。Supervisor 可以串行调度多个 Agent，并行案例里的三个节点也可以都只是普通函数。区分**角色分工、执行顺序和决策权归属**，比记住某个架构名字更重要。

## 常见错误清单

**把每个 LLM 调用都称为 Agent。** 固定调用一个模型只是模型节点；Agent 的核心是模型能动态影响后续过程。

**并行写同一字段却没有 Reducer。** 先定义合并语义，再写图，不要把状态冲突留到运行时碰运气。

**在 Reducer 字段上手动拼接旧值。** 配置了追加 Reducer 后，节点只返回增量；如果返回「旧列表 + 新列表」，Reducer 可能再追加一次，造成重复。

**用 `operator.add` 代替 `add_messages` 管理消息。** 普通列表追加不能按消息 ID 更新已有消息，也不提供消息格式转换。

**配置了 Checkpointer，却忘记 `thread_id`。** 没有线程标识，运行时无法知道该读写哪一份状态。

**认为同一 `thread_id` 的所有调用都是「恢复中断」。** 普通新输入、失败后继续、回答中断和历史重放是不同的调用方式。

**在 `interrupt()` 前执行非幂等副作用。** 恢复时节点会从头重跑，邮件、支付和写入操作必须防重。

**让模型路由没有结束条件。** 条件循环、Supervisor 和工具 Agent 都应有步数、轮数、预算或明确终止条件。

**所有 Agent 永远共享全部历史。** 这容易导致上下文膨胀和角色干扰，应按任务需要传递结构化信息或使用 Subgraph 隔离。

**为了架构看起来高级而使用多 Agent。** 多 Agent 会增加模型调用、交接损耗和调试难度，只有收益明确时才值得引入。

## 可视化调试：在 VSCode 里看 LangGraph

前面所有概念都停留在代码和文字上。实际写图时，最容易让人「哦，原来是这样」的一刻，往往是第一次看到图被画出来：节点是不是孤立的、条件边连对了没有、并行分支有没有都汇到汇总节点。LangGraph 本身提供编程式的绘图方法，VSCode 扩展则把这件事搬进了编辑器，改代码的同时就能看到结构变化。

### 代码内绘图 vs 编辑器内可视化

先区分两种「看图」的方式，它们解决的是不同问题：

| 方式 | 触发时机 | 看什么 | 适合 |
| --- | --- | --- | --- |
| `app.get_graph().draw_mermaid_png()` / `draw_ascii()` | 运行代码后 | 已编译图的静态拓扑 | 在测试、文档或 CI 里产出图 |
| VSCode 扩展 | 编辑 `.py` 文件时 | 代码里定义的图结构，随保存实时更新 | 开发调试，不用跑代码 |

`draw_mermaid_png()` 的典型用法是：

```python
app = builder.compile()
app.get_graph().draw_mermaid_png(output_file_path="graph.png")
```

它的前提是图已经编译、代码已经能运行。编辑器内可视化扩展则反过来：它静态解析你的 Python 文件，不需要执行，适合边写边对结构。

### LangGraph Visualizer：在编辑器里看结构图

市场上最直接的选择是 **LangGraph Visualizer**（发布者 hfloveyy，扩展 ID `hfloveyy.langgraphv`）。它是社区扩展，MIT 协议、免费，提供中文 README，安装量在同类里靠前。它的定位是**结构图可视化与编辑**，不是运行时调试。

安装有两种方式：

1. VSCode 里按 `Cmd+P`（Windows / Linux 为 `Ctrl+P`），粘贴：

   ```
   ext install hfloveyy.langgraphv
   ```

2. 在扩展面板搜索 `LangGraph Visualizer` 后点击安装。

使用步骤：

1. 打开一个含有 LangGraph 结构的 Python 文件，或者用命令面板从模板新建；
2. 按 `Cmd+Shift+P` 打开命令面板，执行 **Open LangGraph Visualizer**；
3. 编辑器里会出现一张交互式图，节点、边、条件分支一目了然；
4. 保存文件（`Cmd+S` / `Ctrl+S`）后，图会随代码变化实时刷新。

它的几个实用功能：

- 交互式拖动、缩放和选中节点；
- 自动纵向 / 横向布局切换；
- 可视化添加节点、修改结构，并同步回 Python 代码；
- 命令面板里的 **New LangGraph** 可以从模板快速起一个新项目。

需要注意它的边界：它看的是**代码静态结构**，所以画出来的是「这张图有哪些节点、怎么连」，而不是「这次执行走了哪条边、状态变成了什么」。要看后者，需要接运行时调试工具。

用本文的多 Agent 案例举例，编辑器里看到的大致是这样一张图：

```text
                  ┌─────────────┐
                  │  researcher │
                  └──────┬──────┘
                         │
┌───────┐          ┌─────▼──────┐          ┌──────────┐
│ START │ ───────► │ supervisor │ ───────► │  writer  │
└───────┘          └─────┬──────┘          └────┬─────┘
                         │                      │
                  ┌──────▼──────┐               │
                  │   reviewer  │ ◄─────────────┘
                  └──────┬──────┘
                         │
                    finish → END
```

实线是固定边，supervisor 发出的动态路由由 `Command` 决定，在可视化里会显示为可能的分支。这张图能帮你立刻发现：reviewer 之后是否漏了回到 supervisor 的边、某个节点是不是成了孤岛、条件循环有没有出口。

### 想看执行过程：进阶调试扩展

如果你的需求不只是「看结构」，而是想看到**节点逐个点亮、状态在节点间如何变化、出错时停在哪一步**，结构图扩展就不够了。这类运行时可视化需要扩展连接到实际运行的图，属于另一个层级。两个值得了解的社区选项：

- **VizLang Studio**（`vkfolio.vizlang-studio`）：开源的 LangGraph 可视化调试器，在 VSCode 内提供图画布、执行动画（节点完成变绿、出错变红）、HITL、tracing 和 time travel。
- **GraphLoupe**（`byGao.graphloupe`）：自托管的节点级调试器，可以逐步执行、在节点间对比和 diff 状态、回溯历史、统计每个 LLM 节点的 token，全部本地运行、无需云端账号。

选型时可以这样判断：

- 只想确认图连对了没有 → **LangGraph Visualizer** 足够；
- 想观察一次真实执行的流转和状态 → 选 **VizLang Studio** 或 **GraphLoupe**；
- 需要团队协作、云端 trace 和评测 → 官方的 **LangGraph Studio** / LangSmith 平台更合适，但那是 Web 端，不在 VSCode 里。

最后提醒：这些都是社区扩展，功能和兼容性跟随 LangGraph 版本演进，使用前建议看一下对应扩展的最新 README 和 issue，确认它支持你当前的 LangGraph 版本。

## 一张概念地图收尾

LangGraph 的基础概念可以归纳成四层：

| 层次 | 核心概念 | 回答的问题 |
| --- | --- | --- |
| 数据 | State、Schema、Channel、Reducer、MessagesState | 数据放在哪里，更新怎么合并 |
| 控制流 | Node、Edge、条件边、Super-step、Send、Command | 做什么，接下来做什么 |
| 运行 | Compile、Invoke、Stream、ToolNode、Subgraph | 图如何执行、观察和组合 |
| 持久化 | Checkpointer、Thread、Checkpoint、Store、Interrupt | 如何记住、暂停、恢复和跨会话保存 |

真正需要建立的心智模型只有一句话：

> **LangGraph 把一个长任务表示成「可持久化的共享状态」和「受控的状态转移过程」。**

模型仍然负责生成和判断，工具仍然负责访问外部世界，而 LangGraph 负责让这些步骤能够串行、并行、循环、暂停、恢复，并且在复杂到一定程度时，把控制权明确地交给不同角色。

## 参考资料

- [LangGraph 官方概览](https://docs.langchain.com/oss/python/langgraph/overview)
- [Graph API：State、Node、Edge 与执行模型](https://docs.langchain.com/oss/python/langgraph/graph-api)
- [Workflows and Agents](https://docs.langchain.com/oss/python/langgraph/workflows-agents)
- [Persistence：Checkpointer 与 Store](https://docs.langchain.com/oss/python/langgraph/persistence)
- [Interrupts](https://docs.langchain.com/oss/python/langgraph/interrupts)
- [Streaming](https://docs.langchain.com/oss/python/langgraph/streaming)
- [Subgraphs](https://docs.langchain.com/oss/python/langgraph/use-subgraphs)
- [Send and Command](https://docs.langchain.com/oss/python/langgraph/graph-api-send-command)
- [Multi-agent 模式](https://docs.langchain.com/oss/python/langchain/multi-agent)
- [LangGraph Visualizer - VSCode Marketplace](https://marketplace.visualstudio.com/items?itemName=hfloveyy.langgraphv)
- [LangGraph Visualizer 中文 README](https://github.com/hfyydd/langgraphv/blob/HEAD/README_CN.md)
- [VizLang Studio - VSCode Marketplace](https://marketplace.visualstudio.com/items?itemName=vkfolio.vizlang-studio)
- [GraphLoupe 文档](https://bygao.github.io/GraphLoupe/)
