# What is in this folder

Talk's own code here is `speak.js`, `parts.js`, `thin.js`, `misaki/pack.mjs` and `misaki/src/table.js` (MIT, like the rest of Talk). The rest is other people's work, gzipped, and unchanged except as noted:

| Files | From | License |
| --- | --- | --- |
| `voices/*.bin`, `vocab.json`, and the model downloaded on the first call | [Kokoro-82M](https://huggingface.co/hexgrad/Kokoro-82M) by hexgrad; voices as packed in [kokoro-js](https://www.npmjs.com/package/kokoro-js) 1.2.1, model as packed by [kokoro-onnx](https://github.com/thewh1teagle/kokoro-onnx) | Apache 2.0 |
| `misaki/` | [misaki-js](https://www.npmjs.com/package/misaki-js) 0.2.0, American English only. Changed for Talk: `src/index.js`, `src/lexicon.js` and `src/tagger.js` read word lists packed by `pack.mjs` (`us_gold.bin`, `us_silver.bin`, `tagger.bin`), which hold the same data as the original JSON | Apache 2.0, see `misaki/` for its notices |
| `ort*` | [ONNX Runtime Web](https://github.com/microsoft/onnxruntime) 1.22.0 | MIT, below |

The Apache 2.0 text is in `misaki/LICENSE`.

## ONNX Runtime

MIT License

Copyright (c) Microsoft Corporation

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
