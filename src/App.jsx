import React, { useCallback, useEffect, useRef, useState } from "react";
import * as cocoSsd from "@tensorflow-models/coco-ssd";
import "@tensorflow/tfjs";
import { Camera, CameraOff, ScanEye, CircleHelp, RefreshCw } from "lucide-react";
import { lookupPrice } from "./priceProvider";

const INTERESTING = new Set([
  "laptop", "cell phone", "keyboard", "mouse", "tv", "remote",
  "book", "clock", "bottle", "cup", "chair", "couch", "dining table",
  "backpack", "handbag", "suitcase", "sports ball", "bicycle",
  "skateboard", "wine glass", "vase", "microwave", "oven", "toaster"
]);

function prettyName(name) {
  const map = {
    "cell phone": "スマートフォン", laptop: "ノートPC", keyboard: "キーボード",
    mouse: "マウス", tv: "テレビ", remote: "リモコン", book: "本",
    clock: "時計", bottle: "ボトル", cup: "カップ", chair: "椅子",
    couch: "ソファ", "dining table": "テーブル", backpack: "リュック",
    handbag: "バッグ", suitcase: "スーツケース", bicycle: "自転車",
    skateboard: "スケートボード", "wine glass": "グラス", vase: "花瓶",
    microwave: "電子レンジ", oven: "オーブン", toaster: "トースター"
  };
  return map[name] || name;
}

export default function App() {
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const streamRef = useRef(null);
  const modelRef = useRef(null);
  const busyRef = useRef(false);
  const rafRef = useRef(null);
  const lastLookupRef = useRef(0);
  const [cameraOn, setCameraOn] = useState(false);
  const [modelReady, setModelReady] = useState(false);
  const [status, setStatus] = useState("モデルを読み込んでいます…");
  const [error, setError] = useState("");
  const [detections, setDetections] = useState([]);
  const [fps, setFps] = useState(0);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        setStatus("物体認識モデルを読み込み中…");
        modelRef.current = await cocoSsd.load({ base: "lite_mobilenet_v2" });
        if (active) {
          setModelReady(true);
          setStatus("準備完了。カメラを起動してください。");
        }
      } catch (e) {
        if (active) {
          setError("認識モデルを読み込めませんでした。通信環境を確認して再読み込みしてください。");
          setStatus("モデル読み込み失敗");
        }
      }
    })();
    return () => { active = false; stopCamera(); };
  }, []);

  const stopCamera = useCallback(() => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    if (streamRef.current) streamRef.current.getTracks().forEach(t => t.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setCameraOn(false);
    setDetections([]);
  }, []);

  const startCamera = useCallback(async () => {
    setError("");
    if (!navigator.mediaDevices?.getUserMedia) {
      setError("このブラウザではカメラを利用できません。HTTPS接続またはlocalhostで開いてください。");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } }
      });
      streamRef.current = stream;
      videoRef.current.srcObject = stream;
      await videoRef.current.play();
      setCameraOn(true);
      setStatus("画面全体を自動認識中");
      runDetection();
    } catch (e) {
      setError("カメラを起動できません。ブラウザのカメラ権限を許可してください。");
    }
  }, []);

  const runDetection = useCallback(async () => {
    if (!modelRef.current || !videoRef.current || !canvasRef.current) return;
    if (busyRef.current) {
      rafRef.current = requestAnimationFrame(runDetection);
      return;
    }
    const video = videoRef.current;
    if (video.readyState < 2 || !video.videoWidth) {
      rafRef.current = requestAnimationFrame(runDetection);
      return;
    }
    busyRef.current = true;
    const started = performance.now();
    try {
      const predictions = await modelRef.current.detect(video, 12, 0.45);
      const canvas = canvasRef.current;
      const rect = video.getBoundingClientRect();
      const sx = rect.width / video.videoWidth;
      const sy = rect.height / video.videoHeight;
      canvas.width = Math.round(rect.width * devicePixelRatio);
      canvas.height = Math.round(rect.height * devicePixelRatio);
      const ctx = canvas.getContext("2d");
      ctx.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
      ctx.clearRect(0, 0, rect.width, rect.height);

      const visible = predictions
        .filter(p => p.score >= 0.45 && INTERESTING.has(p.class))
        .map((p, i) => ({
          id: `${p.class}-${i}`,
          className: p.class,
          name: prettyName(p.class),
          score: p.score,
          bbox: p.bbox
        }));

      visible.forEach((item) => {
        const [x, y, w, h] = item.bbox;
        const left = x * sx, top = y * sy, width = w * sx, height = h * sy;
        ctx.strokeStyle = "#56e39f";
        ctx.lineWidth = 2;
        ctx.strokeRect(left, top, width, height);
        const label = `${item.name}  ${Math.round(item.score * 100)}%`;
        ctx.font = "600 13px system-ui";
        const tw = ctx.measureText(label).width;
        const labelY = Math.max(0, top - 27);
        ctx.fillStyle = "rgba(10, 22, 18, .92)";
        ctx.fillRect(left, labelY, tw + 16, 24);
        ctx.fillStyle = "#8df0bc";
        ctx.fillText(label, left + 8, labelY + 16);
      });

      setDetections(visible);
      setFps(Math.round(1000 / Math.max(1, performance.now() - started)));
    } catch (e) {
      // Keep camera alive; a transient inference error should not crash the UI.
    } finally {
      busyRef.current = false;
      if (streamRef.current) rafRef.current = requestAnimationFrame(runDetection);
    }
  }, []);

  useEffect(() => () => stopCamera(), [stopCamera]);

  const recognized = detections.length;

  return (
    <main className="shell">
      <header className="topbar">
        <div className="brand"><span className="brandIcon"><ScanEye size={21}/></span><div><strong>AI Product Scanner</strong><small>REAL-TIME OBJECT DETECTION</small></div></div>
        <span className={`live ${cameraOn ? "on" : ""}`}><i />{cameraOn ? "LIVE" : "OFFLINE"}</span>
      </header>

      <section className="intro">
        <div><p className="eyebrow">BROWSER MVP / PHASE 1</p><h1>映った商品を、<em>自動で見つける。</em></h1>
        <p className="sub">撮影ボタン不要。カメラ映像を解析して、画面内の物体をリアルタイムに検出します。</p></div>
        <div className="status"><span className={modelReady ? "dot good" : "dot"} />{status}</div>
      </section>

      <section className="workspace">
        <div className="cameraPanel">
          <div className="panelHead"><span><Camera size={16}/> カメラビュー</span><span className="muted">{cameraOn ? `${recognized} 件検出 · 約${fps} FPS` : "カメラ未起動"}</span></div>
          <div className="viewfinder">
            <video ref={videoRef} playsInline muted />
            <canvas ref={canvasRef} />
            {!cameraOn && <div className="cameraPlaceholder"><CameraOff size={42}/><strong>カメラを起動してください</strong><span>商品を映すと自動で検出します</span></div>}
            {cameraOn && <div className="scanBadge"><span/> SCREEN-WIDE SCANNING</div>}
          </div>
          <div className="controls">
            {!cameraOn
              ? <button className="primary" disabled={!modelReady} onClick={startCamera}><Camera size={17}/> カメラを起動</button>
              : <button className="secondary" onClick={stopCamera}><CameraOff size={17}/> カメラを停止</button>}
            <span className="hint">カメラ映像はこの端末内で解析します。</span>
          </div>
          {error && <div className="error">{error}</div>}
        </div>

        <aside className="resultsPanel">
          <div className="panelHead"><span>認識したオブジェクト</span><span className="count">{recognized}</span></div>
          {recognized === 0 ? <div className="empty"><ScanEye size={28}/><strong>まだ検出されていません</strong><span>カメラを起動して、商品を画面に映してください。</span></div> :
            <div className="resultList">{detections.map((d, i) => <div className="result" key={`${d.id}-${i}`}><div className="resultTop"><strong>{d.name}</strong><span>{Math.round(d.score * 100)}%</span></div><div className="pricePending">価格データ未接続</div><small>一般物体として認識 · 商品型番は未特定</small></div>)}</div>}
          <div className="notice"><CircleHelp size={16}/><p><b>この試作品について</b><br/>現在は一般物体の検出段階です。商品名・型番の特定、JAN/QR/OCR読み取り、新品・中古相場の接続は次の開発段階で追加します。架空の価格は表示しません。</p></div>
        </aside>
      </section>

      <footer><span>AI PRODUCT SCANNER</span><span>商品識別・価格検索は次フェーズで接続</span></footer>
    </main>
  );
}
