import os from "node:os";
import { execFileSync } from "node:child_process";
import * as ort from "onnxruntime-node";

const PROVIDER_LABELS = {
  cpu: "CPU",
  cuda: "CUDA",
  coreml: "CoreML",
  dml: "DirectML",
  tensorrt: "TensorRT",
  webgpu: "WebGPU",
  wasm: "WASM",
  webnn: "WebNN",
  openvino: "OpenVINO",
  qnn: "QNN",
};

export function providerLabel(name) {
  return PROVIDER_LABELS[name] ?? name;
}

function detectGpus() {
  try {
    if (process.platform === "darwin") {
      const output = execFileSync(
        "system_profiler",
        ["SPDisplaysDataType", "-detailLevel", "mini"],
        { encoding: "utf8", timeout: 4_000 }
      );
      const chips = [...output.matchAll(/Chipset Model:\s*(.+)/g)].map((m) => m[1].trim());
      const metal = [...output.matchAll(/Metal Support:\s*(.+)/g)].map((m) => m[1].trim());
      return [...new Set(chips.map((chip, index) => (metal[index] ? `${chip} (${metal[index]})` : chip)))];
    }

    if (process.platform === "linux") {
      const output = execFileSync(
        "nvidia-smi",
        ["--query-gpu=name,memory.total", "--format=csv,noheader"],
        { encoding: "utf8", timeout: 3_000 }
      );
      return output
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean);
    }
  } catch {
    // GPU tooling is optional; CPU-only machines are fine.
  }

  return [];
}

function bundledProviders() {
  try {
    return ort.listSupportedBackends?.()?.map((backend) => backend.name) ?? [];
  } catch {
    return [];
  }
}

export function getSystemInfo() {
  const cpus = os.cpus();

  return {
    platform: process.platform,
    arch: process.arch,
    node: process.version,
    cpuModel: cpus[0]?.model ?? "Unknown CPU",
    cores: cpus.length,
    memoryGB: Number((os.totalmem() / 1024 ** 3).toFixed(1)),
    gpus: detectGpus(),
    bundledProviders: bundledProviders(),
  };
}

export function describeDevice(executionProviders, system) {
  const primary = executionProviders[0] ?? "cpu";
  const gpu = system.gpus[0];

  if (primary === "cpu") {
    return `CPU (${system.cpuModel})`;
  }

  const accelerator = providerLabel(primary);
  const fallback = executionProviders.includes("cpu") ? " + CPU fallback" : "";
  return `${accelerator}${gpu ? ` on ${gpu}` : ""}${fallback}`;
}
