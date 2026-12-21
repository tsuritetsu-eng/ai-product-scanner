import React, { useCallback, useEffect, useRef, useState } from "react";
import * as cocoSsd from "@tensorflow-models/coco-ssd";
import "@tensorflow/tfjs";
import { BrowserMultiFormatReader } from "@zxing/browser";
import { createWorker } from "tesseract.js";
import { Camera, CameraOff, ScanEye, CircleHelp, Barcode, Search, PackageCheck, ScanText } from "lucide-react";
import { lookupBarcode } from "./productLookup";

const INTERESTING = new Set(["laptop","cell phone","keyboard","mouse","tv","remote","book","clock","bottle","cup","chair","couch","dining table","backpack","handbag","suitcase","bicycle","skateboard","microwave","oven","toaster"]);
const NAMES = {"cell phone":"スマートフォン",laptop:"ノートPC",keyboard:"キーボード",mouse:"マウス",tv:"テレビ",remote:"リモコン",book:"本",clock:"時計",bottle:"ボトル",cup:"カップ",chair:"椅子",couch:"ソファ","dining table":"テーブル",backpack:"リュック",handbag:"バッグ",suitcase:"スーツケース",bicycle:"自転車",skateboard:"スケートボード",microwave:"電子レンジ",oven:"オーブン",toaster:"トースター"};
const prettyName = name => NAMES[name] || name;

export default function App() {
  const videoRef=useRef(null), canvasRef=useRef(null), streamRef=useRef(null), modelRef=useRef(null);
  const rafRef=useRef(null), busyRef=useRef(false), scanControlsRef=useRef(null), lastBarcodeRef=useRef("");
  const ocrWorkerRef=useRef(null), ocrTimerRef=useRef(null), ocrBusyRef=useRef(false);
  const [cameraOn,setCameraOn]=useState(false), [modelReady,setModelReady]=useState(false);
  const [status,setStatus]=useState("認識モデルを読み込んでいます…"), [error,setError]=useState("");
  const [detections,setDetections]=useState([]), [fps,setFps]=useState(0);
  const [barcode,setBarcode]=useState(""), [product,setProduct]=useState(null), [lookupState,setLookupState]=useState("idle");
  const [ocrText,setOcrText]=useState(""), [ocrStatus,setOcrStatus]=useState("OCR準備中…");

  useEffect(()=>{let active=true;(async()=>{try{modelRef.current=await cocoSsd.load({base:"lite_mobilenet_v2"});if(active){setModelReady(true);setStatus("準備完了。カメラを起動してください。");}}catch(e){if(active){setError("物体認識モデルを読み込めませんでした。通信環境を確認して再読み込みしてください。");setStatus("モデル読み込み失敗");}}})();return()=>{active=false;};},[]);

  const stopCamera=useCallback(()=>{
    if(rafRef.current)cancelAnimationFrame(rafRef.current);
    if(ocrTimerRef.current)clearTimeout(ocrTimerRef.current);
    ocrTimerRef.current=null;
    if(ocrWorkerRef.current){ocrWorkerRef.current.terminate().catch(()=>{});ocrWorkerRef.current=null;}
    ocrBusyRef.current=false;
    if(scanControlsRef.current){scanControlsRef.current.stop();scanControlsRef.current=null;}
    if(streamRef.current)streamRef.current.getTracks().forEach(t=>t.stop());
    streamRef.current=null;if(videoRef.current)videoRef.current.srcObject=null;
    busyRef.current=false;setCameraOn(false);setDetections([]);setOcrText("");setOcrStatus("停止中");setStatus("カメラ停止中");
  },[]);

  const runDetection=useCallback(async()=>{
    if(!modelRef.current||!videoRef.current||!canvasRef.current)return;
    if(busyRef.current){rafRef.current=requestAnimationFrame(runDetection);return;}
    const video=videoRef.current;
    if(video.readyState<2||!video.videoWidth){rafRef.current=requestAnimationFrame(runDetection);return;}
    busyRef.current=true;const started=performance.now();
    try{
      const predictions=await modelRef.current.detect(video,12,0.45);
      const canvas=canvasRef.current,rect=video.getBoundingClientRect(),sx=rect.width/video.videoWidth,sy=rect.height/video.videoHeight;
      canvas.width=Math.round(rect.width*devicePixelRatio);canvas.height=Math.round(rect.height*devicePixelRatio);
      const ctx=canvas.getContext("2d");ctx.setTransform(devicePixelRatio,0,0,devicePixelRatio,0,0);ctx.clearRect(0,0,rect.width,rect.height);
      const visible=predictions.filter(p=>p.score>=0.45&&INTERESTING.has(p.class)).map((p,i)=>({id:`${p.class}-${i}`,className:p.class,name:prettyName(p.class),score:p.score,bbox:p.bbox}));
      visible.forEach(item=>{const [x,y,w,h]=item.bbox,left=x*sx,top=y*sy,width=w*sx,height=h*sy;ctx.strokeStyle="#56e39f";ctx.lineWidth=2;ctx.strokeRect(left,top,width,height);const label=product?.name?prettyName(item.className):item.name;ctx.font="600 13px system-ui";const tw=ctx.measureText(label).width,labelY=Math.max(0,top-27);ctx.fillStyle="rgba(10,22,18,.92)";ctx.fillRect(left,labelY,tw+16,24);ctx.fillStyle="#8df0bc";ctx.fillText(label,left+8,labelY+16);});
      setDetections(visible);setFps(Math.round(1000/Math.max(1,performance.now()-started)));
    }catch(e){}finally{busyRef.current=false;if(streamRef.current)rafRef.current=requestAnimationFrame(runDetection);}
  },[product]);

  const handleBarcode=useCallback(async(code)=>{
    if(!code||code===lastBarcodeRef.current)return;
    lastBarcodeRef.current=code;setBarcode(code);setProduct(null);setLookupState("loading");setStatus("バーコードを読み取り、商品名を照合中…");
    const found=await lookupBarcode(code);
    if(found){setProduct(found);setLookupState("found");setStatus("バーコードから商品情報を取得しました。形状認識は補助情報です。");}
    else{setLookupState("notfound");setStatus("バーコードは読めましたが、商品データが見つかりません。");}
  },[]);

  const startCamera=useCallback(async()=>{
    setError("");setBarcode("");setProduct(null);setLookupState("idle");setOcrText("");setOcrStatus("OCRエンジンを準備中…");lastBarcodeRef.current="";
    if(!navigator.mediaDevices?.getUserMedia){setError("このブラウザではカメラを利用できません。HTTPS接続で開いてください。");return;}
    try{
      const stream=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:"environment"},width:{ideal:1280},height:{ideal:720}}});
      streamRef.current=stream;videoRef.current.srcObject=stream;await videoRef.current.play();setCameraOn(true);
      setStatus("バーコードを優先してスキャン中。商品が見つからない場合は形状を補助表示します。");
      const reader=new BrowserMultiFormatReader();
      const controls=await reader.decodeFromVideoElement(videoRef.current,(result)=>{
        if(result){const format=result.getBarcodeFormat?.();const code=result.getText();handleBarcode(code);}
      });
      if(streamRef.current)scanControlsRef.current=controls;else controls.stop();
      runDetection();
      (async()=>{
        try{
          const worker=await createWorker("jpn+eng");
          if(!streamRef.current){await worker.terminate();return;}
          ocrWorkerRef.current=worker;
          setOcrStatus("文字を読み取り中");
          const scanText=async()=>{
            if(!streamRef.current||!videoRef.current||!ocrWorkerRef.current)return;
            if(ocrBusyRef.current){ocrTimerRef.current=setTimeout(scanText,1800);return;}
            if(videoRef.current.readyState<2||!videoRef.current.videoWidth){ocrTimerRef.current=setTimeout(scanText,1800);return;}
            ocrBusyRef.current=true;
            try{
              const source=videoRef.current, canvas=document.createElement("canvas");
              const scale=Math.min(1,1000/source.videoWidth);
              canvas.width=Math.round(source.videoWidth*scale);canvas.height=Math.round(source.videoHeight*scale);
              canvas.getContext("2d",{willReadFrequently:true}).drawImage(source,0,0,canvas.width,canvas.height);
              const result=await ocrWorkerRef.current.recognize(canvas);
              const text=(result?.data?.text||"").split(/\\n+/).map(line=>line.trim()).filter(Boolean).slice(0,8).join(" / ");
              if(text)setOcrText(text);
              setOcrStatus(text?"ラベル・型番の文字を検出":"文字が見つかりません。商品ラベルを近づけてください");
            }catch(e){setOcrStatus("OCR読み取り中にエラーが発生しました");}
            finally{ocrBusyRef.current=false;if(streamRef.current)ocrTimerRef.current=setTimeout(scanText,3500);}
          };
          scanText();
        }catch(e){setOcrStatus("OCRエンジンを読み込めませんでした。通信環境を確認してください");}
      })();
    }catch(e){setError(`カメラまたはバーコードスキャナーを起動できませんでした: ${e?.message||"権限・対応状況を確認してください"}`);stopCamera();}
  },[handleBarcode,runDetection,stopCamera]);

  useEffect(()=>()=>stopCamera(),[stopCamera]);
  const recognized=detections.length;
  return <main className="shell">
    <header className="topbar"><div className="brand"><span className="brandIcon"><ScanEye size={21}/></span><div><strong>AI Product Scanner</strong><small>BARCODE-FIRST PRODUCT RECOGNITION</small></div></div><span className={`live ${cameraOn?"on":""}`}><i/>{cameraOn?"LIVE":"OFFLINE"}</span></header>
    <section className="intro"><div><p className="eyebrow">BROWSER MVP / PHASE 2</p><h1>バーコードから、<em>商品を特定する。</em></h1><p className="sub">バーコード → 商品データベース → カメラの形状情報、の順で照合します。見た目だけで型番を断定しません。</p></div><div className="status"><span className={`dot ${modelReady?"good":""}`}/>{status}</div></section>
    <section className="workspace"><div className="cameraPanel"><div className="panelHead"><span><Camera size={16}/> カメラビュー</span><span className="muted">{cameraOn?`${recognized} 件の形状候補 · 約${fps} FPS`:"カメラ未起動"}</span></div>
      <div className="viewfinder"><video ref={videoRef} playsInline muted/><canvas ref={canvasRef}/>{!cameraOn&&<div className="cameraPlaceholder"><CameraOff size={42}/><strong>カメラを起動してください</strong><span>バーコードを画面内に映してください</span></div>}{cameraOn&&<div className="scanBadge"><span/> BARCODE-FIRST SCANNING</div>}</div>
      <div className="controls">{!cameraOn?<button className="primary" disabled={!modelReady} onClick={startCamera}><Camera size={17}/> カメラを起動</button>:<button className="secondary" onClick={stopCamera}><CameraOff size={17}/> カメラを停止</button>}<span className="hint">バーコード読み取りと形状検出を端末内で実行します。</span></div>{error&&<div className="error">{error}</div>}
    </div>
    <aside className="resultsPanel"><div className="panelHead"><span><Barcode size={16}/> 商品の照合結果</span><span className="count">{recognized}</span></div>
      <div className="barcodeCard"><div className="sectionLabel"><Barcode size={15}/> 1. バーコード</div><strong className="barcodeValue">{barcode||"バーコード待機中…"}</strong><small>JAN / EAN / UPC など</small></div>
      <div className="productCard"><div className="sectionLabel"><Search size={15}/> 2. 商品データベース</div>{lookupState==="loading"?<p>商品情報を検索中…</p>:product?<><strong className="productName">{product.name}</strong>{product.brand&&<span className="productBrand">{product.brand}</span>}<small>{product.source} · コード照合済み</small></>:lookupState==="notfound"?<p>コードは読み取れましたが、対応データベースに商品情報がありません。未登録の商品として扱います。</p>:<p>バーコードを読み取ると商品名を検索します。</p>}</div>
      <div className="shapeCard"><div className="sectionLabel"><PackageCheck size={15}/> 3. 実際の形・見た目</div>{recognized?detections.slice(0,4).map(d=><div className="shapeRow" key={d.id}><span>{d.name}</span><b>{Math.round(d.score*100)}%</b></div>):<p>カメラ内の形状を補助情報として検出します。</p>}{product&&<small className="supportNote">形状情報は商品名の補助確認用です。現時点では同一商品との一致を保証しません。</small>}</div>
      <div className="ocrCard"><div className="sectionLabel"><ScanText size={15}/> 4. OCR・ラベル文字認識</div><span className="ocrStatus">{ocrStatus}</span><p>{ocrText||"商品名・メーカー名・型番・規格などの文字を探しています。ラベルをカメラに近づけてください。"}</p><small>OCRの文字は検索候補として使用します。読み取っただけでは商品を確定しません。</small></div>
      <div className="notice"><CircleHelp size={16}/><p><b>データ対応について</b><br/>UPCitemdb、Open Food Facts、Open Beauty Facts、Open Products Facts、Open Pet Food Facts、Google Booksを順番に照合します。データベースに登録がない商品は商品名を断定しません。GS1 Japanの業務用商品データベースは別途利用条件の確認が必要です。価格情報はまだ未接続です。</p></div>
    </aside></section>
    <footer><span>AI PRODUCT SCANNER</span><span>バーコード優先 · 商品データ照合 · 形状は補助</span></footer>
  </main>;
}
