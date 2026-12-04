# Source code

`tessella-engine-source.zip` is the complete corresponding source of the Tessella sound engine this kit runs
(`melodee.wasm`, sha256 `8e62f61b2aa0434c…`), under the GNU General Public License, version 3 only. It is a modified
version of [Tessera](https://github.com/Rastapopolix/tessera) (Theo Dainis), [Melodee](https://github.com/keremimo/melodee)
(Kerem Kilic, Ellic Studio) and [Felucca](https://github.com/hugelton/Felucca) (Leo Kuroshita, Hügelton Instruments).

To rebuild it byte for byte (Docker; the compiler image it was built with, emcc 7.0.1 (ac0578743420bcbe9a4f77d0b6599c25f8d43702)):

    unzip tessella-engine-source.zip -d engine && cd engine
    docker run --rm -e SOURCE_DATE_EPOCH=1796373203 -v "$PWD":/src -w /src \
      emscripten/emsdk@sha256:73aece2e0ab748487945ad117b79fc4d277e9f656e54fc800a9b1a0a6562715b sh web/sim/build.sh

`SOURCE.md` inside the zip says how to regenerate the generated headers from their generators. The same engine runs the public site, https://stephenwil.github.io/tessella-showcase/.
