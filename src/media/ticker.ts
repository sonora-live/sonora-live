// A steady timer for drawing video: a worker's interval, because a page in the background has its own timers slowed
// to once a second (and animation frames stopped), a worker's are not.

// One tick at a time: the next is sent only once the page has handled the last ('done'). A page too busy to keep
// up (no graphics processor, a slow machine) then gets fewer ticks, later, instead of a queue of them that grows
// for as long as it lasts and holds everything else on the page (a lesson frozen for seconds, then longer).
const SOURCE = `let t=null,busy=false;onmessage=(e)=>{if(e.data==='done'){busy=false;return}clearInterval(t);busy=false;if(e.data>0)t=setInterval(()=>{if(!busy){busy=true;postMessage(0)}},e.data)}`;

/** Call `fn` every `ms` (or less often, when the page is too busy); returns the stop. */
export function workerTicker(ms: number, fn: () => void): () => void {
  const url = URL.createObjectURL(new Blob([SOURCE], { type: 'text/javascript' }));
  const w = new Worker(url);
  URL.revokeObjectURL(url);
  w.onmessage = () => {
    try {
      fn();
    } finally {
      w.postMessage('done');
    }
  };
  w.postMessage(ms);
  return () => w.terminate();
}

const firefox = typeof navigator !== 'undefined' && /Firefox\//.test(navigator.userAgent);

/**
 * A canvas as a video track, with a frame each time it is drawn (`frame()` after drawing). Chromium: frames pushed
 * one by one (captureStream(0) + requestFrame), so a tab in the background keeps its frame rate. Firefox does not
 * encode pushed frames (a recording got nothing until it stopped): there each change of the canvas is one. (Not "at most
 * 30 a second": of pictures that come every 33 ms it leaves out the one that is a little early, and 17 to 24 were left:
 * HTMLCanvasElement.cpp, RequestedFrameRefreshObserver.)
 */
export function canvasTrack(canvas: HTMLCanvasElement): { track: MediaStreamTrack; frame: () => void } {
  if (firefox) {
    return { track: canvas.captureStream().getVideoTracks()[0], frame: () => {} };
  }
  const track = canvas.captureStream(0).getVideoTracks()[0] as CanvasCaptureMediaStreamTrack;
  return { track, frame: () => track.requestFrame?.() };
}
