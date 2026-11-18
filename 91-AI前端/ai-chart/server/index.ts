import 'dotenv/config'
import express from 'express';
import OpenAI from 'openai'

const app = express()
app.use(express.json({ limit: '1mb' }))

const client = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY,
  baseURL: process.env.OPENAI_BASE_URL
})

const SYSTEM_PROMPT = '你是一个简洁的前端技术助手，用中文回答，优先给结论再解释。'

// app.post('/api/chat', async (req, res) => {
//   const history = req.body?.messages
//   console.log('history: ', JSON.stringify(req.body, null, 2))
//   if (!Array.isArray(history)) {
//     return res.status(400).json({ error: 'messages 必须是数组' })
//   }

//   // 非流式版本：await 会等模型把全文生成完才 resolve，一次性拿到完整数据
//   const response = await client.chat.completions.create({
//     model: process.env.MODEL!,
//     messages: [
//       { role: 'system', content: SYSTEM_PROMPT },
//       ...history.slice(-20), // 只去最后20条，控制token成本
//     ]
//   })

//   // res.json：发送即结束 —— 内部会自动调 res.end() 关闭连接，执行后不能再发任何数据
//   res.json({ content: response.choices[0].message.content })
// })
//
// writeHead 只发送状态行和响应头，连接保持打开，之后可以一直 res.write() 推数据。
// 注意：响应头每个连接只能发一次，writeHead 之后就不能再改状态码 / Content-Type（见 catch 里的说明）
// SSE 响应头三件套 + 反向代理透传
function writeSSEHeader(res: express.Response) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no'
  })

  res.flushHeaders()
}

// 统一的事件协议：前端只认这 3 种事件
type SSEEvent =
  | { type: 'delta'; content: string }
  | { type: 'done'; content: string }                    // 全文，供前端校验
  | { type: 'error'; message: string }

// 【核心问题】res 的"返回数据"方法，哪些执行后中断、哪些执行后还能继续发：
// ① res.json() / res.send()：发送后立即 end() 关闭连接，执行后不能再发 → 配 return 中断逻辑（见下面 400 分支）
// ② res.write()：只推一段数据，连接保持打开，执行后还能继续发 → SSE 流式全靠它
// ③ res.end()：终止信号，执行后连接关闭 → 之后任何 write 都无效，响应到此结束
app.post('/api/chat', async (req, res) => {
  const history = req.body?.message;

  // res.status() 只设置状态码并返回 res（支持链式调用），真正"发送数据"的是 json()；
  // json() 发送后立即关闭连接，执行后不能再发 → 所以必须 return，中断后面的 SSE 逻辑
  if (!Array.isArray(history)) return res.status(400).json({ error: '参数错误' })

  writeSSEHeader(res);

  const abort = new AbortController()
  req.on('close', () => abort.abort())

  // 心跳也是 res.write：执行后连接不断，可以反复调用。
  // ': ping' 是 SSE 协议里的注释行（冒号开头，前端 EventSource 会自动忽略），
  // 用来防止代理 / 网关把长时间没有数据的连接掐断；结尾的 \n\n 表示一条 SSE 消息结束
  const heartbeat = setInterval(() => res.write(': ping\n\n'), 15_000)

  let full = ''

  try {
    // stream: true 时，await 只等到"响应开始"就 resolve（拿到可迭代的流），
    // 此时内容还没到齐 —— 靠下面的 for await 一块一块取，属于"执行后继续返回数据"
    const stream = await client.chat.completions.create(
      {
        model: process.env.MODEL!,
        stream: true,
        messages: [
          {
            role: 'system', content: SYSTEM_PROMPT,
          },
          ...history.slice(-20),
        ]
      },
      { signal: abort.signal }
    )

    for await (const chunk of stream) {
      const delta = chunk.choices[0]?.delta?.content ?? ''
      if (delta) {
        full += delta;
        // 每收到一段增量就推一条事件；write 执行后连接依然打开，
        // 下一个 chunk 到了还能继续推 —— 这和 res.json"发完即断"是本质区别
        res.write(`data: ${JSON.stringify({ type: 'delta', content: delta } as SSEEvent)}\n\n`)
      }
    }
    // 收尾事件：把拼接好的全文发一遍，供前端校验自己的拼接结果；
    // write 之后连接其实还开着，要等 finally 里的 res.end() 才真正关闭
    res.write(`data: ${JSON.stringify({type: 'done', content: full} as SSEEvent)}\n\n`)
  } catch (err: any) {
    // 出错也只能用 SSE 事件告知前端，不能用 res.json 兜底：
    // 响应头早在 writeHead 时就发出去了，此时再改状态码 / Content-Type 已经来不及
    if (err.name !== 'AbortError') {
      res.write(`data: ${JSON.stringify({ type: 'error', message: err?.message ?? '模型调用失败' } as SSEEvent)}\n\n`)
    }
  } finally {
    clearInterval(heartbeat)
    // res.end 是唯一的"终止"方法：调用后响应完成、连接关闭，
    // 前端（EventSource / fetch reader）据此认为流已结束；之后再 write 任何数据都无效
    res.end()
  }
})

app.listen(3000, () => { console.log('http://localhost:3000') })
