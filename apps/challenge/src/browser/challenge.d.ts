// challenge.js is imported as text (wrangler.jsonc "rules": Text for **/browser/*.js) and served
// as /challenge.js; it is never executed in the Worker.
declare const source: string;
export default source;
