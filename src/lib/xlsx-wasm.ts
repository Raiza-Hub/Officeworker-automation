"use client";

import { setWasmSource } from "@extend-ai/react-xlsx";

// Next.js/Turbopack guidance: serve the WASM from public/ instead of ?url.
setWasmSource("/duke_sheets_wasm_bg.wasm");
