// Where a finished page loads the engine and three.js from.
export const SITE = 'https://smoothhliam.github.io/agentic-engine/';
/** Pages keep working when the engine changes: this folder only ever gets compatible updates. */
export const RUNTIME = SITE + 'runtime/1/';
export const THREE_VERSION = '0.188.0';
export const importMap = (): string => `<script type="importmap">
{
  "imports": {
    "three": "${RUNTIME}three.js",
    "three/addons/": "https://cdn.jsdelivr.net/npm/three@${THREE_VERSION}/examples/jsm/",
    "agentic-engine": "${RUNTIME}agentic-engine.js"
  }
}
</script>`;
/** For pages that use three.js on its own. */
export const threeImportMap = (): string => `<script type="importmap">
{
  "imports": {
    "three": "https://cdn.jsdelivr.net/npm/three@${THREE_VERSION}/build/three.module.js",
    "three/addons/": "https://cdn.jsdelivr.net/npm/three@${THREE_VERSION}/examples/jsm/"
  }
}
</script>`;
