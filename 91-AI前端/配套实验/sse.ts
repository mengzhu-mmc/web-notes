export type SSEFrame = { event: string; data: string; id: string };

// 标准 data/event/id 分帧；不负责重连、JSON 解析或业务终态。
export class SSEDecoder {
  private decoder = new TextDecoder("utf-8", { fatal: true });
  private line = "";
  private data: string[] = [];
  private event = "message";
  private id = "";
  private previousCR = false;
  private frameUnits = 0;
  private finished = false;
  constructor(
    private emit: (frame: SSEFrame) => void,
    private limit = 1_048_576,
  ) {}

  push(bytes: Uint8Array) {
    if (this.finished) throw new Error("解析器已经结束");
    this.consume(this.decoder.decode(bytes, { stream: true }));
  }
  finish() {
    if (this.finished) throw new Error("解析器已经结束");
    this.finished = true;
    this.consume(this.decoder.decode());
    // EOF 不替代事件末尾空行；未完整分帧的数据不提交。
  }
  private consume(text: string) {
    for (const char of text) {
      if (this.previousCR && char === "\n") {
        this.previousCR = false;
        continue;
      }
      this.previousCR = char === "\r";
      if (char === "\r" || char === "\n") this.commitLine();
      else {
        this.line += char;
        this.frameUnits += char.length;
        if (this.frameUnits > this.limit)
          throw new Error("SSE 事件超过大小预算");
      }
    }
  }
  private commitLine() {
    const line = this.line;
    this.line = "";
    if (!line) {
      const frame = this.data.length
        ? { event: this.event, data: this.data.join("\n"), id: this.id }
        : null;
      this.data = [];
      this.event = "message";
      this.frameUnits = 0;
      if (frame) this.emit(frame);
      return;
    }
    if (line.startsWith(":")) return;
    const colon = line.indexOf(":");
    const name = colon < 0 ? line : line.slice(0, colon);
    let value = colon < 0 ? "" : line.slice(colon + 1);
    if (value.startsWith(" ")) value = value.slice(1);
    if (name === "data") this.data.push(value);
    else if (name === "event") this.event = value || "message";
    else if (name === "id" && !value.includes("\0")) this.id = value;
  }
}
