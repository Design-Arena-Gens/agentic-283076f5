"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";

function readFileAsImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = url;
  });
}

type ShadowControls = {
  neckIntensity: number; // 0..1
  neckRadius: number; // px proportion * width
  neckOffsetY: number; // proportion of height (- to up)
  dropIntensity: number; // 0..1
  dropBlur: number; // px proportion * width
  dropOffsetX: number; // proportion * width
  dropOffsetY: number; // proportion * height
  background: "white" | "transparent";
};

const DEFAULTS: ShadowControls = {
  neckIntensity: 0.35,
  neckRadius: 0.18,
  neckOffsetY: 0.03,
  dropIntensity: 0.35,
  dropBlur: 0.04,
  dropOffsetX: 0.01,
  dropOffsetY: 0.03,
  background: "white",
};

export default function Editor() {
  const [file, setFile] = useState<File | null>(null);
  const [processing, setProcessing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [controls, setControls] = useState<ShadowControls>(DEFAULTS);
  const [resultUrl, setResultUrl] = useState<string | null>(null);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const onSelectFile = useCallback(async (f: File) => {
    setFile(f);
    setResultUrl(null);
    setError(null);
  }, []);

  const onFiles = useCallback((files: FileList | null) => {
    if (!files || files.length === 0) return;
    const f = files[0];
    if (!/^image\//.test(f.type)) {
      setError("Wybierz plik graficzny.");
      return;
    }
    onSelectFile(f);
  }, [onSelectFile]);

  const handleDrop = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    onFiles(e.dataTransfer.files);
  }, [onFiles]);

  const handleBrowse = useCallback(() => inputRef.current?.click(), []);

  const process = useCallback(async () => {
    if (!file) return;
    setProcessing(true);
    setError(null);
    try {
      const img = await readFileAsImage(file);
      // dynamic import to ensure client-side only
      const { removeBackground } = await import("@imgly/background-removal");
      const blob = await removeBackground(img, { debug: false });

      const cutoutUrl = URL.createObjectURL(blob);
      const cutoutImg = await readFileAsImage(new File([blob], "cutout.png", { type: "image/png" }));

      const maxDim = 1600; // quality for export
      const scale = Math.min(maxDim / cutoutImg.width, maxDim / cutoutImg.height, 1);
      const targetW = Math.round(cutoutImg.width * scale);
      const targetH = Math.round(cutoutImg.height * scale);

      const canvas = canvasRef.current!;
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext("2d")!;

      // Background
      ctx.clearRect(0, 0, targetW, targetH);
      if (controls.background === "white") {
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, targetW, targetH);
      }

      // Drop shadow (behind subject)
      if (controls.dropIntensity > 0) {
        const shadowCanvas = document.createElement("canvas");
        shadowCanvas.width = targetW;
        shadowCanvas.height = targetH;
        const sctx = shadowCanvas.getContext("2d")!;
        // draw the subject silhouette to build shadow mask
        sctx.drawImage(cutoutImg, 0, 0, targetW, targetH);
        // convert alpha to solid black for mask
        const imgData = sctx.getImageData(0, 0, targetW, targetH);
        const data = imgData.data;
        for (let i = 0; i < data.length; i += 4) {
          const a = data[i + 3];
          data[i] = 0; // R
          data[i + 1] = 0; // G
          data[i + 2] = 0; // B
          data[i + 3] = a; // keep alpha
        }
        sctx.putImageData(imgData, 0, 0);
        // blur using CSS filter when drawing
        const offX = controls.dropOffsetX * targetW;
        const offY = controls.dropOffsetY * targetH;
        (ctx as any).filter = `blur(${Math.max(1, controls.dropBlur * targetW)}px)`;
        ctx.globalAlpha = Math.min(1, controls.dropIntensity);
        ctx.drawImage(shadowCanvas, offX, offY);
        ctx.globalAlpha = 1;
        (ctx as any).filter = "none";
      }

      // Draw subject
      ctx.drawImage(cutoutImg, 0, 0, targetW, targetH);

      // Neck shadow (approximate ellipse under collar near top center)
      if (controls.neckIntensity > 0) {
        const neckY = estimateCollarY(cutoutImg, targetW, targetH);
        const cx = targetW / 2;
        const cy = neckY + controls.neckOffsetY * targetH;
        const rx = controls.neckRadius * targetW;
        const ry = rx * 0.6;
        // radial gradient
        const grad = ctx.createRadialGradient(cx, cy, 1, cx, cy, Math.max(rx, ry));
        const intensity = Math.min(0.9, controls.neckIntensity);
        grad.addColorStop(0, `rgba(0,0,0,${intensity})`);
        grad.addColorStop(0.6, `rgba(0,0,0,${intensity * 0.25})`);
        grad.addColorStop(1, "rgba(0,0,0,0)");
        ctx.save();
        // clip to subject alpha to avoid spilling outside garment
        const mask = document.createElement("canvas");
        mask.width = targetW;
        mask.height = targetH;
        const mctx = mask.getContext("2d")!;
        mctx.drawImage(cutoutImg, 0, 0, targetW, targetH);
        ctx.globalCompositeOperation = "multiply";
        ctx.drawImage(mask, 0, 0);
        ctx.globalCompositeOperation = "source-over";
        // draw gradient with elliptical transform
        ctx.save();
        ctx.beginPath();
        ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
        ctx.clip();
        ctx.fillStyle = grad;
        ctx.fillRect(cx - rx, cy - ry, rx * 2, ry * 2);
        ctx.restore();
        ctx.restore();
      }

      const outUrl = canvas.toDataURL(controls.background === "white" ? "image/jpeg" : "image/png", 0.95);
      setResultUrl(outUrl);
      URL.revokeObjectURL(cutoutUrl);
    } catch (e: any) {
      console.error(e);
      setError("Przetwarzanie nie powiod?o si?. Spr?buj innym zdj?ciem.");
    } finally {
      setProcessing(false);
    }
  }, [file, controls]);

  useEffect(() => {
    // auto process when file changes
    if (file) {
      process();
    }
  }, [file, process]);

  const onControl = useCallback(
    (key: keyof ShadowControls, value: number | string) => {
      setControls((c) => ({ ...c, [key]: value } as ShadowControls));
      setResultUrl(null);
    },
    []
  );

  const download = useCallback((fmt: "png" | "jpg") => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const mime = fmt === "png" ? "image/png" : "image/jpeg";
    const data = canvas.toDataURL(mime, 0.95);
    const a = document.createElement("a");
    a.href = data;
    a.download = `packshot.${fmt}`;
    a.click();
  }, []);

  return (
    <div className="row">
      <div className="left panel">
        <div
          className="drop"
          onDragOver={(e) => e.preventDefault()}
          onDrop={handleDrop}
        >
          Przeci?gnij zdj?cie T-shirtu tutaj lub
          <br />
          <button className="button secondary" style={{ marginTop: 8 }} onClick={handleBrowse}>
            Wybierz plik
          </button>
          <input
            ref={inputRef}
            type="file"
            accept="image/*"
            style={{ display: "none" }}
            onChange={(e) => onFiles(e.target.files)}
          />
          <div className="hint" style={{ marginTop: 8 }}>Najlepiej proste uj?cie przodu na neutralnym tle.</div>
        </div>

        <div style={{ height: 12 }} />

        <div className="controls">
          <label>Intensywno?? dekoltu</label>
          <input type="range" min={0} max={1} step={0.01} value={controls.neckIntensity} onChange={(e) => onControl("neckIntensity", parseFloat(e.target.value))} />

          <label>Promie? dekoltu</label>
          <input type="range" min={0.05} max={0.4} step={0.01} value={controls.neckRadius} onChange={(e) => onControl("neckRadius", parseFloat(e.target.value))} />

          <label>Pozycja dekoltu Y</label>
          <input type="range" min={-0.05} max={0.1} step={0.005} value={controls.neckOffsetY} onChange={(e) => onControl("neckOffsetY", parseFloat(e.target.value))} />

          <label>Cie? pod koszulk?</label>
          <input type="range" min={0} max={1} step={0.01} value={controls.dropIntensity} onChange={(e) => onControl("dropIntensity", parseFloat(e.target.value))} />

          <label>Rozmycie cienia</label>
          <input type="range" min={0.005} max={0.1} step={0.005} value={controls.dropBlur} onChange={(e) => onControl("dropBlur", parseFloat(e.target.value))} />

          <label>Przesuni?cie cienia X</label>
          <input type="range" min={-0.05} max={0.05} step={0.005} value={controls.dropOffsetX} onChange={(e) => onControl("dropOffsetX", parseFloat(e.target.value))} />

          <label>Przesuni?cie cienia Y</label>
          <input type="range" min={0} max={0.1} step={0.005} value={controls.dropOffsetY} onChange={(e) => onControl("dropOffsetY", parseFloat(e.target.value))} />

          <label>T?o</label>
          <select value={controls.background} onChange={(e) => onControl("background", e.target.value)}>
            <option value="white">Bia?e</option>
            <option value="transparent">Przezroczyste</option>
          </select>
        </div>

        <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
          <button className="button" disabled={!file || processing} onClick={process}>
            {processing ? "Przetwarzanie..." : "Przetw?rz ponownie"}
          </button>
          <button className="button secondary" disabled={!file} onClick={() => setControls(DEFAULTS)}>
            Resetuj ustawienia
          </button>
        </div>

        {error && <div style={{ color: "#b91c1c", marginTop: 8 }}>{error}</div>}
      </div>

      <div className="right panel">
        <div className="canvasWrap">
          <canvas ref={canvasRef} className="preview" />
        </div>
        <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
          <button className="button" onClick={() => download("png")} disabled={!file}>Pobierz PNG</button>
          <button className="button secondary" onClick={() => download("jpg")} disabled={!file}>Pobierz JPG</button>
        </div>
      </div>
    </div>
  );
}

function estimateCollarY(img: HTMLImageElement, width: number, height: number): number {
  // Heuristic: scan down from top center to first solid pixels to locate collar line
  // Draw to temp canvas to read alpha
  const tmp = document.createElement("canvas");
  tmp.width = width;
  tmp.height = height;
  const ctx = tmp.getContext("2d")!;
  ctx.drawImage(img, 0, 0, width, height);
  const data = ctx.getImageData(0, 0, width, height).data;
  const centerX = Math.floor(width / 2);
  const threshold = 24; // alpha threshold
  for (let y = Math.floor(height * 0.05); y < Math.floor(height * 0.35); y++) {
    // sample a small horizontal window around center to be robust
    let hit = 0;
    for (let dx = -8; dx <= 8; dx++) {
      const x = Math.min(width - 1, Math.max(0, centerX + dx));
      const idx = (y * width + x) * 4 + 3; // alpha
      if (data[idx] > threshold) hit++;
    }
    if (hit > 8) {
      return y;
    }
  }
  return Math.floor(height * 0.18); // fallback
}
