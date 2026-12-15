Stockfish 19, lite single-threaded WebAssembly build
=====================================================

stockfish-19-lite-single.js and stockfish-19-lite-single.wasm are unchanged copies of
the files in the stockfish npm package, version 19.0.2 (Stockfish.js by Nathan Rugg,
based on Stockfish by the Stockfish developers, with a lite network by Chris Bao).

The online demo runs them in Web Workers to analyse games in the visitor's browser.

License: GNU General Public License version 3; the full text is in COPYING.txt.
Source code:
  https://github.com/nmrugg/stockfish.js (tag v19.0.2)
  https://github.com/official-stockfish/Stockfish

These two files are covered by the GPL. The rest of Blunderman is MIT licensed and
talks to the engine only through the UCI protocol, as a separate program.

SHA-256
  2ecba87750dc4dbd47085c1975610980f0cedba87ebab2e47a91f43ba5c3404c  stockfish-19-lite-single.js
  ee4f115bdb2d32cadf96cada104a05b5ec257d7ad6f57582190b49bc71f096de  stockfish-19-lite-single.wasm
