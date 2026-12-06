# Vendored libraries

Bundled so the editor works fully offline. Files are unmodified copies from cdnjs; licenses from the npm packages.

| Library | Version | License | Source |
|---|---|---|---|
| CodeMirror | 5.65.16 | MIT (`codemirror/LICENSE`) | https://cdnjs.cloudflare.com/ajax/libs/codemirror/5.65.16/ |
| KaTeX | 0.19.1 | MIT (`katex/LICENSE`) | https://cdnjs.cloudflare.com/ajax/libs/KaTeX/0.19.1/ (`katex.min.js`, `katex.min.css`, and the `.woff2` files in `fonts/`); identical to `dist/` in the npm package `katex@0.19.1`. Only the `.woff2` fonts are included: the stylesheet also names `.woff` and `.ttf` files, which browsers that read `.woff2` never ask for |
| pdf.js | 4.10.38 | Apache-2.0 (`pdfjs/LICENSE`) | https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.10.38/ (`pdf.min.mjs`, `pdf.worker.min.mjs`); identical to `build/` in the npm package `pdfjs-dist@4.10.38` |

To update, download the same file list at the new version, check it against the npm package, and replace this table and the checksums below (`sha256sum` from this folder; CI checks them). Before choosing a pdf.js version, check its security advisories (github.com/mozilla/pdf.js/security/advisories): 4.10.38 is outside the ranges of CVE-2024-4367 (<= 4.1.392) and CVE-2026-16633 (5.6.83 to 6.2.107). KaTeX 0.19.1 is past every fix in its advisories (github.com/KaTeX/KaTeX/security/advisories); the newest, GHSA-238p-pmpm-9mq7, was fixed in 0.18.2.

## SHA-256

```
a69862c96bb9201693e29c78d041f9085a79785cafaf80a9cb3d228c6f99f828  ./codemirror/addon/dialog/dialog.min.css
b11516c9c96f4d593f4427d4d70cddcb3520ebe6c19048cd62db641250ea2dc4  ./codemirror/addon/dialog/dialog.min.js
f359c5f395a2a08191557d40b61ef8c3893803da9019171cc44b8d9c8c7d4a3a  ./codemirror/addon/edit/matchbrackets.min.js
98d3a590d2d60037ead413dc70aae17b05da6bde62528d2365a540fde4852887  ./codemirror/addon/search/jump-to-line.min.js
0b5f19d72d5febca9b2bb3d471489eadd92ff2c18d29fef5335bbb536cba6692  ./codemirror/addon/search/searchcursor.min.js
bbca0b4ba03a94163a1eaa604b45ef038c12d8572b7cc16a41dd287b40cc998c  ./codemirror/addon/selection/active-line.min.js
11077112ab6955d29fe41085c62365c7d4a2f00a570c7475e2aec2a8cbc85fc4  ./codemirror/codemirror.min.css
f102bb61fb2ac45c3a611847edd9948faad0ab22a83a2dfa9974be5031079b15  ./codemirror/codemirror.min.js
6d31310a4719d151d198b604864fa7cb7dcaa5013888863585e06d7c7085f3d8  ./codemirror/mode/markdown/markdown.min.js
6d19a4ba8b05a354935ceebf490582faffa047c86c4715a2b504b14319eb6399  ./codemirror/mode/python/python.min.js
ebc5cb8e191cf20207a2477db7dc4ffb08329e9e40d3487b9113ae1c68eafa53  ./codemirror/mode/stex/stex.min.js
0cdd387c9590a1a9f9794560022dbb59654a7d86f187aa0c81495ad42d3a7308  ./katex/fonts/KaTeX_AMS-Regular.woff2
de7701e42cf1f4cf0b766c03fb27977207eee2f4fd5d76fa82188406da43ea4c  ./katex/fonts/KaTeX_Caligraphic-Bold.woff2
5d53e70ad607c2352162dec9e0923fb54ecdafaccbf604cd8dcf7d00facb989b  ./katex/fonts/KaTeX_Caligraphic-Regular.woff2
74444efd593c005e3f4573b44524704c0af0a937fe911cca9e94068d0d140d3f  ./katex/fonts/KaTeX_Fraktur-Bold.woff2
51814d270d06ff0255dba0799994fa4d8c84d11f09951d47595f4abb1f3602dc  ./katex/fonts/KaTeX_Fraktur-Regular.woff2
0f60d1b897938ec918c8ce073092411baf9438f6739465693ff18b0f9d20b021  ./katex/fonts/KaTeX_Main-Bold.woff2
99cd42a3c072d918f2f44984a807cf7aa16e13545fd0875fc07c6c65f99e715b  ./katex/fonts/KaTeX_Main-BoldItalic.woff2
97479ca6cce906abc961ecac96faa5f9ca2e61b8e7670d475826bcdee9a7c267  ./katex/fonts/KaTeX_Main-Italic.woff2
c2342cd8b869e01752a9321dc17213fc40d4d04c79688c1d43f2cf316abd7866  ./katex/fonts/KaTeX_Main-Regular.woff2
dc47344dbb6cb5b655c8460d561f4df5f501b90c804ad3c6cec65fe322351ab1  ./katex/fonts/KaTeX_Math-BoldItalic.woff2
7af58c5ec8f132a2ddde9027c6d7814decce4d3b822a11192a42a20e2e973264  ./katex/fonts/KaTeX_Math-Italic.woff2
e99ae51144bf1232efcc1bfe5add36262c6866b0faab24fa75740e1b98577a62  ./katex/fonts/KaTeX_SansSerif-Bold.woff2
00b26ac825e2095056396e0553b8ac26d3f8ad158c3826e28b4c45b385c4714a  ./katex/fonts/KaTeX_SansSerif-Italic.woff2
68e8c73ef42afd3ccec58bf0fba302cce448938e7fc020a5e31f8a952eee1342  ./katex/fonts/KaTeX_SansSerif-Regular.woff2
036d4e95149b69ff9bcc0cd55771efeb25ffa3947293e69acd78d5ac328c684b  ./katex/fonts/KaTeX_Script-Regular.woff2
6b47c40166b6dbe21a5dfca7718413f2147fd2399be1ba605d8ad39cedf25dfe  ./katex/fonts/KaTeX_Size1-Regular.woff2
d04c54219f9eaec6d4d4fd42dfb28785975a4794d6b2fc71e566b9cd6db842dd  ./katex/fonts/KaTeX_Size2-Regular.woff2
73d591271b1604960cb10bb90fee021670af7297017e0e98480b332d11f51995  ./katex/fonts/KaTeX_Size3-Regular.woff2
a4af7d414440a1c1790825cfb700cf9cf43b0f2c4b04f0ebc523011ad9853ec0  ./katex/fonts/KaTeX_Size4-Regular.woff2
71d517d67827787cfabdf186914cc3358eda539e37931941f2b2fd4a21f68c0b  ./katex/fonts/KaTeX_Typewriter-Regular.woff2
00e0b094171b07f58422075f469b4feac2b2f7bce1aeec943c08da4d697f4dcf  ./katex/katex.min.css
fa140498b8cfc8302cbe5e7cb1bdbc1f952bc38b3fa258ede09e73edbf9a74bc  ./katex/katex.min.js
27fc2a057a00f92a4334ad06e17dbd7259912954e9fb7f76400bcca5fd190a9c  ./pdfjs/pdf.min.mjs
1baa1844c89c80a5b2797c916e75ab29254be46d8e9cb53cb6364d7aad84be36  ./pdfjs/pdf.worker.min.mjs
```
