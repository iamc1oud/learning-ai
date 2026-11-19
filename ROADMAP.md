# LLM Inference Engines — Learning Roadmap

16 weeks, ~8–10 h/week. Each phase ends with a **proof** (something you build or measure).
If you can't pass the proof, don't move on.

Tracks run side by side:
- **Learn** — papers, videos, code reading.
- **Build** — small from-scratch code (Python first, then Rust).
- **Platform** — the learning app itself (Rust + rig + MongoDB + Next.js). Building it is Rust practice.

Legend: 📄 paper · 💻 code · 🎥 video · 📘 article/book · ⭐ do this first if short on time

---

## Phase 0 — Setup & math refresh (Week 1)

Goal: tools work, linear algebra + probability basics feel familiar.

- ⭐🎥 3Blue1Brown — Neural Networks series, ch. 5–7 (GPT, attention, MLPs): https://www.3blue1brown.com/topics/neural-networks
- 📘 PyTorch "Learn the Basics": https://pytorch.org/tutorials/beginner/basics/intro.html
- 📘 The Rust Book (skim ch. 1–10 if rusty): https://doc.rust-lang.org/book/
- Install: Python 3.11+, PyTorch, Rust, Docker (for MongoDB), Ollama (https://ollama.com) for local models.

**Proof:** run `ollama run llama3.2` locally; multiply two matrices in PyTorch and explain the shapes.

---

## Phase 1 — Transformer fundamentals (Weeks 2–4)

Goal: understand exactly what a decoder-only LLM computes.

Learn
- ⭐🎥 Karpathy, *Neural Networks: Zero to Hero* (do at least micrograd, makemore pt1, "Let's build GPT", "Let's build the GPT Tokenizer"): https://karpathy.ai/zero-to-hero.html
- ⭐📄 Attention Is All You Need (2017): https://arxiv.org/abs/1706.03762
- 📘 The Illustrated Transformer: https://jalammar.github.io/illustrated-transformer/
- 📘 The Illustrated GPT-2: https://jalammar.github.io/illustrated-gpt2/
- 📘 The Annotated Transformer (paper + code side by side): https://nlp.seas.harvard.edu/annotated-transformer/
- 📄 GPT-2 — Language Models are Unsupervised Multitask Learners: https://cdn.openai.com/better-language-models/language_models_are_unsupervised_multitask_learners.pdf
- 📄 GPT-3 — Language Models are Few-Shot Learners: https://arxiv.org/abs/2005.14165

Modern architecture pieces (what Llama/Qwen/Mistral actually use)
- 📄 LLaMA: https://arxiv.org/abs/2302.13971
- 📄 RoPE (RoFormer): https://arxiv.org/abs/2104.09864
- 📄 RMSNorm: https://arxiv.org/abs/1910.07467
- 📄 SwiGLU (GLU Variants Improve Transformer): https://arxiv.org/abs/2002.05202
- 📄 Multi-Query Attention: https://arxiv.org/abs/1911.02150
- 📄 Grouped-Query Attention: https://arxiv.org/abs/2305.13245

Code
- ⭐💻 karpathy/nanoGPT: https://github.com/karpathy/nanoGPT
- 💻 karpathy/minbpe (tokenizer): https://github.com/karpathy/minbpe
- 💻 rasbt/LLMs-from-scratch (book + notebooks): https://github.com/rasbt/LLMs-from-scratch

**Proof:** train a char-level GPT on a small text with your own code; explain on paper the tensor shapes of Q, K, V for batch=2, seq=8, heads=4, d_model=64.

---

## Phase 2 — Inference from scratch (Weeks 5–6)

Goal: generate tokens from a real model with code you wrote. Understand prefill vs decode, KV cache, sampling.

Learn
- ⭐📘 Transformer Inference Arithmetic (kipply): https://kipp.ly/transformer-inference-arithmetic/
- 📘 Lilian Weng — Large Transformer Model Inference Optimization: https://lilianweng.github.io/posts/2023-01-10-inference-optimization/
- 📘 HF — Text generation strategies (greedy, top-k, top-p, temperature): https://huggingface.co/docs/transformers/generation_strategies

Code (read in this order)
- ⭐💻 karpathy/llama2.c — full Llama inference in one C file: https://github.com/karpathy/llama2.c
- 💻 pytorch-labs/gpt-fast — fast inference in <1000 lines PyTorch: https://github.com/pytorch-labs/gpt-fast
- ⭐💻 huggingface/candle — Rust ML framework (see `candle-examples/examples/llama`): https://github.com/huggingface/candle

Build
1. Python: load a small model (e.g. TinyLlama / Qwen2.5-0.5B) weights, write forward pass yourself, compare logits to HF `transformers` (max abs diff < 1e-3).
2. Add KV cache. Measure tokens/sec with and without it.
3. Port to Rust with candle.

**Proof:** your Rust binary generates coherent text from Qwen2.5-0.5B (or similar); KV cache gives a measurable speedup you can report as a number.

---

## Phase 3 — Hardware & performance mental model (Weeks 7–8)

Goal: know *why* decode is memory-bound and prefill is compute-bound. Read a roofline.

Learn
- ⭐📘 Making Deep Learning Go Brrrr From First Principles (Horace He): https://horace.io/brrr_intro.html
- ⭐📘 How to Scale Your Model (Google DeepMind, chapters on rooflines + inference): https://jax-ml.github.io/scaling-book/
- 📄 Efficiently Scaling Transformer Inference (Pope et al.): https://arxiv.org/abs/2211.05102
- 📄 FlashAttention: https://arxiv.org/abs/2205.14135
- 📄 FlashAttention-2: https://arxiv.org/abs/2307.08691
- 📄 FlashAttention-3: https://arxiv.org/abs/2407.08608
- 🎥 GPU MODE lectures (CUDA, Triton, profiling): https://github.com/gpu-mode/lectures
- 📘 Book: *Programming Massively Parallel Processors* (Hwu, Kirk, El Hajj) — ch. 1–6

Code / exercises
- 💻 srush/GPU-Puzzles: https://github.com/srush/GPU-Puzzles
- 💻 srush/Triton-Puzzles: https://github.com/srush/Triton-Puzzles
- 💻 Triton fused attention tutorial: https://triton-lang.org/main/getting-started/tutorials/06-fused-attention.html
- 💻 Dao-AILab/flash-attention: https://github.com/Dao-AILab/flash-attention

**Proof:** for your Phase 2 model, compute by hand the bytes moved per decode step and the theoretical max tokens/sec on your hardware's memory bandwidth; compare to measured.

---

## Phase 4 — Quantization & llama.cpp (Weeks 9–10)

Goal: understand how models fit on small hardware. Read a real production engine.

Learn
- 📄 LLM.int8(): https://arxiv.org/abs/2208.07339
- ⭐📄 GPTQ: https://arxiv.org/abs/2210.17323
- ⭐📄 AWQ: https://arxiv.org/abs/2306.00978
- 📄 SmoothQuant: https://arxiv.org/abs/2211.10438
- 📄 QLoRA (NF4): https://arxiv.org/abs/2305.14314
- 📘 Maarten Grootendorst — A Visual Guide to Quantization: https://newsletter.maartengrootendorst.com/p/a-visual-guide-to-quantization

Code
- ⭐💻 ggml-org/llama.cpp (read `ggml` tensor ops, GGUF format, `llama-bench`): https://github.com/ggml-org/llama.cpp
- 💻 ggml-org/ggml: https://github.com/ggml-org/ggml
- 💻 EricLBuehler/mistral.rs — Rust inference engine w/ quantization: https://github.com/EricLBuehler/mistral.rs

Build
- Add int8 weight-only quantization to your Rust engine. Measure size, speed, and perplexity change.

**Proof:** table of {fp16, int8, llama.cpp Q4_K_M} × {model size, tok/s, perplexity} for the same model.

---

## Phase 5 — Serving systems (Weeks 11–13) — core of "inference engines"

Goal: understand how vLLM/SGLang serve many users at once.

Learn
- ⭐📄 Orca — continuous (iteration-level) batching: https://www.usenix.org/conference/osdi22/presentation/yu
- ⭐📄 vLLM / PagedAttention: https://arxiv.org/abs/2309.06180
- ⭐📄 SGLang / RadixAttention (prefix caching): https://arxiv.org/abs/2312.07104
- 📄 Sarathi-Serve (chunked prefill): https://arxiv.org/abs/2403.02310
- 📄 Speculative decoding (Leviathan et al.): https://arxiv.org/abs/2211.17192
- 📄 Speculative sampling (Chen et al., DeepMind): https://arxiv.org/abs/2302.01318
- 📄 Medusa: https://arxiv.org/abs/2401.10774
- 📄 EAGLE: https://arxiv.org/abs/2401.15077
- 📄 StreamingLLM (attention sinks): https://arxiv.org/abs/2309.17453
- 📄 Survey — A Survey on Efficient Inference for LLMs: https://arxiv.org/abs/2404.14294

Code (read small → big)
- ⭐💻 GeeeekExplorer/nano-vllm — vLLM ideas in ~1.2k lines: https://github.com/GeeeekExplorer/nano-vllm
- ⭐💻 vllm-project/vllm (scheduler, block manager, model runner): https://github.com/vllm-project/vllm
- 💻 sgl-project/sglang: https://github.com/sgl-project/sglang
- 💻 huggingface/text-generation-inference — Rust router in front of Python model server (great for you): https://github.com/huggingface/text-generation-inference

Build
- Rust: put your engine behind an HTTP server (axum), OpenAI-compatible `/v1/chat/completions` with streaming (SSE).
- Add continuous batching: new requests join the running batch between decode steps.
- Benchmark throughput vs number of concurrent users.

**Proof:** at 16 concurrent clients, continuous batching beats one-request-at-a-time throughput by a number you measured; streaming works from `curl`.

---

## Phase 6 — Advanced topics (Weeks 14–15)

Pick 2–3.
- 📄 Megatron-LM (tensor parallelism): https://arxiv.org/abs/1909.08053
- 📄 Switch Transformers (MoE): https://arxiv.org/abs/2101.03961
- 📄 Mixtral of Experts: https://arxiv.org/abs/2401.04088
- 📄 DeepSeek-V2 (Multi-head Latent Attention): https://arxiv.org/abs/2405.04434
- 📄 DeepSeek-V3: https://arxiv.org/abs/2412.19437
- 📄 DistServe (disaggregated prefill/decode): https://arxiv.org/abs/2401.09670
- 📄 Splitwise: https://arxiv.org/abs/2311.18677
- 📘 HF Ultra-Scale Playbook (training-side parallelism, optional): https://huggingface.co/spaces/nanotron/ultrascale-playbook
- 📘 Stanford CS336 — Language Modeling from Scratch (course, all materials online): https://stanford-cs336.github.io/

**Proof:** one-page note per topic explaining the problem it solves, with a diagram — in the platform.

---

## Phase 7 — Capstone (Week 16)

Ship `mini-engine`: Rust inference server with KV cache, int8 quant, continuous batching, OpenAI-compatible streaming API.
Point the learning platform's rig client at it (rig supports OpenAI-compatible endpoints), so your own app runs on your own engine.

**Proof:** platform's "explain this paper" feature works end-to-end against `mini-engine`; benchmark report vs llama.cpp on same model.

---

## Platform track (runs alongside, ~2 h/week)

Rust (axum + rig) · MongoDB · Next.js.

| Weeks | Feature |
|---|---|
| 1–2 | Seed this roadmap into MongoDB; list phases + resources; mark done |
| 3–4 | Markdown notes per resource (create/edit/search) |
| 5–7 | rig: "summarize this paper", "quiz me on my notes" (OpenAI/Anthropic/Ollama) |
| 8–10 | Progress view, weekly streak, spaced-repetition review of quiz cards |
| 16 | Switch rig provider to your own `mini-engine` |

Rig: https://github.com/0xPlaygrounds/rig · docs https://rig.rs

---

## Weekly rhythm

- Mon–Wed: read 1 paper (abstract → figures → method → skim rest). Write 5-line note: problem, idea, cost, numbers, open question.
- Thu–Sat: code.
- Sun: 1-paragraph weekly review; update progress.
