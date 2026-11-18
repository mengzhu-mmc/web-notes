export async function readSEE(response, onEvent: (payload: string) => void) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder()
  let buffer = ''

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break;

      buffer += decoder.decode(value, { stream: true })
      const messages = buffer.split('\n\n')
      buffer = messages.pop() ?? ''

      for (const msg of messages) {
        for (const line of msg.split('\n')) {
          if (line.startsWith('data: ')) onEvent(line.slice(6)) // 注释行(: ping)和空行自动跳过
        }
      }
    }
  } finally {
    reader.releaseLock()
  }
}
