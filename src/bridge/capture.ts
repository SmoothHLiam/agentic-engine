export interface Capture { renderer: any; command(m: any): void }
export function installCapture(_mode: 'play' | 'preview', _post: (m: any, t?: Transferable[]) => void): Capture { return { renderer: null, command() {} }; }
