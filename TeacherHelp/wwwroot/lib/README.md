# Biblioteki zewnętrzne

Pliki skopiowane bez zmian z pakietów npm – aplikacja działa bez internetu (bez CDN).

| Katalog / plik | Pakiet | Wersja | Licencja | Źródło w pakiecie |
|---|---|---|---|---|
| `signalr.min.js` | @microsoft/signalr | 8.0.7 | MIT | `dist/browser/signalr.min.js` |
| `three/three.module.js`, `three/three.core.js` | three | 0.187.0 | MIT (`three/LICENSE`) | `build/` |
| `three/addons/STLLoader.js` | three | 0.187.0 | MIT | `examples/jsm/loaders/` |
| `three/addons/OrbitControls.js` | three | 0.187.0 | MIT | `examples/jsm/controls/` |
| `chess/chess.js` | chess.js | 1.4.0 | BSD-2-Clause (`chess/LICENSE`) | `dist/esm/chess.js` |
| `pyodide/` (pyodide.js, pyodide.asm.mjs, pyodide.asm.wasm, python_stdlib.zip, pyodide-lock.json) | pyodide | 314.0.8 | MPL-2.0 | katalog główny pakietu |
| `codemirror/codemirror.js`, `codemirror.css` | codemirror | 5.65.21 | MIT (`codemirror/LICENSE`) | `lib/` |
| `codemirror/python.js` | codemirror | 5.65.21 | MIT | `mode/python/` |
| `codemirror/show-hint.js`, `show-hint.css` | codemirror | 5.65.21 | MIT | `addon/hint/` |

Moduły three.js importują `'three'` – strona musi mieć mapę importów:

```html
<script type="importmap">{ "imports": { "three": "./lib/three/three.module.js" } }</script>
```

Pyodide ładuje `pyodide.asm.mjs` przez `import()` – serwer musi wysyłać `.mjs` jako JavaScript (mapowanie w `Program.cs`).

Aktualizacja: `npm pack three@<wersja> chess.js@<wersja> pyodide@<wersja> codemirror@5`, rozpakować i podmienić te same pliki.
