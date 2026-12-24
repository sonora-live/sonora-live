/** A file as the browser gives it when one is picked: a reference to the disk. Once it was written again there, moved or
 * unplugged (`gone`), it cannot be read any more, nor any part of it. */
export class OnDisk extends File {
  gone = false;

  override async arrayBuffer(): Promise<ArrayBuffer> {
    if (this.gone) throw new DOMException('changed since it was picked', 'NotReadableError');
    return super.arrayBuffer();
  }

  override async text(): Promise<string> {
    return new TextDecoder().decode(await this.arrayBuffer());
  }

  override slice(from?: number, to?: number, type?: string): Blob {
    const part = super.slice(from, to, type);
    const bytes = part.arrayBuffer.bind(part);
    part.arrayBuffer = async () => (await this.arrayBuffer(), bytes());
    return part;
  }
}
