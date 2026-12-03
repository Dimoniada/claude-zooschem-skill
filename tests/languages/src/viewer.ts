export class Viewer {
  private zoom = 1;

  constructor(private canvas: HTMLCanvasElement) {
    this.draw();
  }

  async load(url: string): Promise<void> {
    const data = await fetch(url);
    if (data.ok) { this.draw(); }
  }

  draw(): void {
    const s = `template { with braces ${this.zoom} }`;
    render(s);
  }

  static create(): Viewer { return new Viewer(document.createElement("canvas")); }
}

export function render(text: string) {
  const inner = function () { return 1; };
}

export const flyTo = async (id: string) => { return id; };
const helper = x => x + 1;
