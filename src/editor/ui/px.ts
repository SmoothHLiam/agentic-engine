import { options } from 'preact';

// Preact 11 no longer turns `width: 20` into `20px`. Every style here is written that way, so add it back.
const PLAIN = /^(opacity|zIndex|flex|flexGrow|flexShrink|fontWeight|lineHeight|order|zoom|gridRow|gridColumn)$/;
const before = options.vnode;
options.vnode = (v: any) => {
  const s = typeof v.type === 'string' && v.props?.style;
  if (s && typeof s === 'object') { const o: Record<string, any> = {}; for (const k in s) o[k] = typeof s[k] === 'number' && !PLAIN.test(k) && !k.startsWith('--') ? s[k] + 'px' : s[k]; v.props.style = o; }
  before?.(v);
};
