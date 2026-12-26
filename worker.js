import { make, buffers } from './maker.js';
onmessage = e => { const r = make(e.data); postMessage({ id: e.data.id, r }, buffers(r)); };
postMessage({ ready: true });
