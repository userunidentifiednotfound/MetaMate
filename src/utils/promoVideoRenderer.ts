// High-DPI 60fps Cinematic SaaS Social Ad Video Renderer for MetaMate
// Supports 16:9 Landscape (YouTube/LinkedIn), 9:16 Vertical (Reels/TikTok/Shorts), and 1:1 Square (Instagram/X)

export type VideoAspectFormat = '16:9' | '9:16' | '1:1';

export interface PromoSceneConfig {
  id: string;
  label: string;
  eyebrow: string;
  headline: string;
  subheadline: string;
  voiceScript: string;
  defaultDurationSec: number;
}

export const DEFAULT_PROMO_SCENES: PromoSceneConfig[] = [
  {
    id: 'intro_hook',
    label: '01 · Hook & Intro',
    eyebrow: 'INTRODUCING METAMATE',
    headline: 'Your buyers want a live demo. Not a calendar link.',
    subheadline: 'Meet the autonomous AI sales engineer.',
    voiceScript:
      'Your buyers want a live product demo right now—not a calendar link for next Tuesday. Meet MetaMate, the AI sales engineer that demos your software live.',
    defaultDurationSec: 5.8,
  },
  {
    id: 'instant_learn',
    label: '02 · Instant Product Learning',
    eyebrow: 'AUTOMATIC PRODUCT INTELLIGENCE',
    headline: 'Drop any URL. Master the product in seconds.',
    subheadline: 'Live website crawling & verified RAG citations.',
    voiceScript:
      'Just paste your website URL. MetaMate crawls every feature, workflow, and pricing page automatically—ready to answer any buyer question with verified facts.',
    defaultDurationSec: 5.8,
  },
  {
    id: 'live_meet_demo',
    label: '03 · Live Meeting & Real Demo',
    eyebrow: 'LIVE MEETING EXECUTION',
    headline: 'Joins the call. Speaks naturally. Runs the real app.',
    subheadline: 'Reads shared screens and clicks real workflows live.',
    voiceScript:
      'MetaMate joins your Google Meet, introduces itself transparently as an AI, listens in real time, reads shared screens, and clicks through live product demos on the spot.',
    defaultDurationSec: 6.4,
  },
  {
    id: 'ai_reports_bi',
    label: '04 · Reports & Sales Intel',
    eyebrow: 'AI REPORTING & ANALYTICS',
    headline: 'Every call becomes a signed executive report.',
    subheadline: 'Lead score, buying signals, objections & draft follow-ups.',
    voiceScript:
      'The second the call wraps, MetaMate delivers a full executive report—complete with lead qualification score, objections raised, buying signals, and a tailored follow-up brief.',
    defaultDurationSec: 6.2,
  },
  {
    id: 'governance',
    label: '05 · Human-in-the-Loop Trust',
    eyebrow: 'ENTERPRISE GOVERNANCE',
    headline: 'Autonomous in the demo. Yours in the deal.',
    subheadline: 'Zero unauthorized pricing. Full approval queue & audit log.',
    voiceScript:
      'And you stay in complete control. MetaMate never invents pricing or confirms contracts without your approval—every action is logged and human-verified.',
    defaultDurationSec: 5.4,
  },
  {
    id: 'cta_outro',
    label: '06 · CTA Outro',
    eyebrow: 'METAMATE AI',
    headline: 'The AI sales engineer that demos your product.',
    subheadline: 'Try MetaMate live today · metamate.ai',
    voiceScript:
      'Turn every prospect into a live product experience. Launch your autonomous AI sales engineer today with MetaMate.',
    defaultDurationSec: 4.8,
  },
];

export function getCanvasDimensions(format: VideoAspectFormat): { width: number; height: number } {
  if (format === '9:16') return { width: 1080, height: 1920 };
  if (format === '1:1') return { width: 1080, height: 1080 };
  return { width: 1920, height: 1080 };
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function easeOutExpo(t: number): number {
  const x = clamp01(t);
  return x === 1 ? 1 : 1 - Math.pow(2, -10 * x);
}

function easeOutBack(t: number): number {
  const x = clamp01(t);
  const c1 = 1.45;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
}

function easeInOutCubic(t: number): number {
  const x = clamp01(t);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const safeW = Math.max(0, w);
  const safeH = Math.max(0, h);
  const radius = Math.max(0, Math.min(r, safeW / 2, safeH / 2));
  ctx.beginPath();
  if (safeW === 0 || safeH === 0) {
    ctx.closePath();
    return;
  }
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + safeW, y, x + safeW, y + safeH, radius);
  ctx.arcTo(x + safeW, y + safeH, x, y + safeH, radius);
  ctx.arcTo(x, y + safeH, x, y, radius);
  ctx.arcTo(x, y, x + safeW, y, radius);
  ctx.closePath();
}

function drawMetaMateMark(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, lightBg = false) {
  if (!(size > 0.5)) return;
  ctx.save();
  roundRectPath(ctx, x, y, size, size, size * 0.24);
  ctx.fillStyle = lightBg ? '#0A0A0A' : '#FFFFFF';
  ctx.fill();

  // Signature stylized M + orange live pulse dot
  ctx.strokeStyle = lightBg ? '#FFFFFF' : '#0A0A0A';
  ctx.lineWidth = size * 0.11;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(x + size * 0.24, y + size * 0.72);
  ctx.lineTo(x + size * 0.24, y + size * 0.30);
  ctx.lineTo(x + size * 0.50, y + size * 0.56);
  ctx.lineTo(x + size * 0.76, y + size * 0.30);
  ctx.lineTo(x + size * 0.76, y + size * 0.72);
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(x + size * 0.80, y + size * 0.22, Math.max(0, size * 0.11), 0, Math.PI * 2);
  ctx.fillStyle = '#FF6B1A';
  ctx.fill();
  ctx.restore();
}

function drawWrappedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number,
  align: CanvasTextAlign = 'center'
): number {
  ctx.textAlign = align;
  const words = text.split(' ');
  const lines: string[] = [];
  let line = '';
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (ctx.measureText(test).width > maxWidth && line) {
      lines.push(line);
      line = w;
    } else {
      line = test;
    }
  }
  if (line) lines.push(line);

  lines.forEach((l, i) => {
    ctx.fillText(l, x, y + i * lineHeight);
  });
  return lines.length * lineHeight;
}

function drawSubtleGrid(ctx: CanvasRenderingContext2D, w: number, h: number, dark: boolean) {
  ctx.save();
  ctx.strokeStyle = dark ? 'rgba(255,255,255,0.045)' : 'rgba(10,10,10,0.045)';
  ctx.lineWidth = 1;
  const step = Math.round(Math.min(w, h) / 14);
  for (let gx = 0; gx < w; gx += step) {
    ctx.beginPath();
    ctx.moveTo(gx, 0);
    ctx.lineTo(gx, h);
    ctx.stroke();
  }
  for (let gy = 0; gy < h; gy += step) {
    ctx.beginPath();
    ctx.moveTo(0, gy);
    ctx.lineTo(w, gy);
    ctx.stroke();
  }
  ctx.restore();
}

function drawWarmGlow(ctx: CanvasRenderingContext2D, cx: number, cy: number, radius: number, alpha = 0.24) {
  ctx.save();
  const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius);
  grad.addColorStop(0, `rgba(255, 107, 26, ${alpha})`);
  grad.addColorStop(0.55, `rgba(255, 138, 60, ${alpha * 0.35})`);
  grad.addColorStop(1, 'rgba(255, 107, 26, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);
  ctx.restore();
}

function drawSocialCaptions(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  script: string,
  progress: number,
  darkScene: boolean
) {
  const words = script.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return;

  // Group into tight 6-word viral ad subtitle chunks
  const chunkSize = w < h ? 5 : 7;
  const totalChunks = Math.ceil(words.length / chunkSize);
  const activeChunkIdx = Math.min(totalChunks - 1, Math.floor(clamp01(progress * 1.04) * totalChunks));
  const startWord = activeChunkIdx * chunkSize;
  const chunkWords = words.slice(startWord, startWord + chunkSize);
  const chunkProgress = clamp01((progress * totalChunks) - activeChunkIdx);
  const highlightWordIdx = Math.min(chunkWords.length - 1, Math.floor(chunkProgress * chunkWords.length));

  const isPortrait = h > w;
  const fontSize = isPortrait ? 34 : 30;
  ctx.save();
  ctx.font = `700 ${fontSize}px Inter, -apple-system, BlinkMacSystemFont, sans-serif`;
  const fullStr = chunkWords.join(' ');
  const textW = ctx.measureText(fullStr).width;
  const padX = 28;
  const boxW = Math.min(w - 80, textW + padX * 2);
  const boxH = fontSize + 28;
  const boxX = (w - boxW) / 2;
  const boxY = isPortrait ? h - 185 : h - 98;

  roundRectPath(ctx, boxX, boxY, boxW, boxH, 16);
  ctx.fillStyle = darkScene ? 'rgba(20, 20, 22, 0.88)' : 'rgba(10, 10, 10, 0.88)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  let cursorX = (w - textW) / 2;
  const textY = boxY + boxH / 2 + fontSize * 0.34;
  ctx.textAlign = 'left';
  chunkWords.forEach((word, i) => {
    ctx.fillStyle = i === highlightWordIdx ? '#FF7A2F' : '#FFFFFF';
    ctx.fillText(word, cursorX, textY);
    cursorX += ctx.measureText(`${word} `).width;
  });
  ctx.restore();
}

export interface RenderFrameParams {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  scene: PromoSceneConfig;
  sceneIndex: number;
  totalScenes: number;
  sceneProgress: number; // 0..1 inside active scene
  globalTimeSec: number;
  showCaptions: boolean;
}

export function renderPromoVideoFrame(params: RenderFrameParams): void {
  const { ctx, width: w, height: h, scene, sceneIndex, totalScenes, sceneProgress: p, globalTimeSec, showCaptions } = params;
  const isPortrait = h > w;
  const isSquare = Math.abs(w - h) < 20;

  ctx.save();
  ctx.clearRect(0, 0, w, h);

  // Subtle cross-fade / scale transition at scene edges
  const enter = easeOutExpo(p / 0.22);
  const exitFade = p > 0.92 ? clamp01((1 - p) / 0.08) : 1;

  const isDarkScene = scene.id === 'intro_hook' || scene.id === 'governance';

  // Background fill
  ctx.fillStyle = isDarkScene ? '#09090B' : '#FAFAFA';
  ctx.fillRect(0, 0, w, h);
  drawSubtleGrid(ctx, w, h, isDarkScene);

  // Ambient moving warm MetaMate glow
  const glowX = w * (0.5 + Math.sin(globalTimeSec * 0.7) * 0.14);
  const glowY = h * (isDarkScene ? 0.42 : 0.56);
  drawWarmGlow(ctx, glowX, glowY, Math.max(w, h) * 0.52, isDarkScene ? 0.22 : 0.16);

  // Scene-specific high-craft motion graphics + real MetaMate UI showcases
  ctx.save();
  ctx.globalAlpha = clamp01(enter * 1.4) * exitFade;

  if (scene.id === 'intro_hook') {
    renderIntroScene(ctx, w, h, scene, p, globalTimeSec, isPortrait);
  } else if (scene.id === 'instant_learn') {
    renderInstantLearnScene(ctx, w, h, scene, p, globalTimeSec, isPortrait, isSquare);
  } else if (scene.id === 'live_meet_demo') {
    renderLiveMeetDemoScene(ctx, w, h, scene, p, globalTimeSec, isPortrait, isSquare);
  } else if (scene.id === 'ai_reports_bi') {
    renderReportsBiScene(ctx, w, h, scene, p, globalTimeSec, isPortrait, isSquare);
  } else if (scene.id === 'governance') {
    renderGovernanceScene(ctx, w, h, scene, p, isPortrait);
  } else {
    renderOutroScene(ctx, w, h, scene, p, globalTimeSec, isPortrait);
  }
  ctx.restore();

  // Top minimal brand watermark + progress timeline bar (ultra-clean SaaS launch polish)
  const topPad = isPortrait ? 56 : 36;
  const sidePad = isPortrait ? 48 : 54;
  drawMetaMateMark(ctx, sidePad, topPad, isPortrait ? 42 : 34, !isDarkScene);
  ctx.fillStyle = isDarkScene ? '#FFFFFF' : '#0A0A0A';
  ctx.font = `700 ${isPortrait ? 26 : 21}px Inter, -apple-system, sans-serif`;
  ctx.textAlign = 'left';
  ctx.fillText('MetaMate', sidePad + (isPortrait ? 54 : 44), topPad + (isPortrait ? 30 : 24));

  // Scene segmented progress bar (Stories / Launch Keynote style)
  const barWidth = isPortrait ? w - sidePad * 2 : 300;
  const barX = isPortrait ? sidePad : w - sidePad - barWidth;
  const barY = isPortrait ? topPad + 64 : topPad + 14;
  const segGap = 8;
  const segW = (barWidth - segGap * (totalScenes - 1)) / totalScenes;
  for (let i = 0; i < totalScenes; i++) {
    const sx = barX + i * (segW + segGap);
    roundRectPath(ctx, sx, barY, segW, 5, 3);
    ctx.fillStyle = isDarkScene ? 'rgba(255,255,255,0.18)' : 'rgba(10,10,10,0.12)';
    ctx.fill();

    const fillRatio = i < sceneIndex ? 1 : i === sceneIndex ? p : 0;
    if (fillRatio > 0) {
      roundRectPath(ctx, sx, barY, Math.max(4, segW * fillRatio), 5, 3);
      ctx.fillStyle = '#FF6B1A';
      ctx.fill();
    }
  }

  // Optional synced social-media captions
  if (showCaptions) {
    drawSocialCaptions(ctx, w, h, scene.voiceScript, p, isDarkScene);
  }

  ctx.restore();
}

// ===========================================================================
// SCENE 1: CINEMATIC KINETIC HOOK & INTRO
// ===========================================================================
function renderIntroScene(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  scene: PromoSceneConfig,
  p: number,
  t: number,
  isPortrait: boolean
) {
  const cx = w / 2;
  const cy = h * 0.46;

  // Animated glowing rings behind emblem
  for (let i = 0; i < 3; i++) {
    const ringP = ((t * 0.45 + i * 0.33) % 1);
    const rad = (isPortrait ? 120 : 95) + ringP * (isPortrait ? 260 : 210);
    ctx.beginPath();
    ctx.arc(cx, cy - (isPortrait ? 260 : 175), rad, 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(255, 107, 26, ${(1 - ringP) * 0.28})`;
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  // Hero Brand Emblem Reveal
  const markScale = easeOutBack(p / 0.28);
  const markSize = (isPortrait ? 116 : 96) * markScale;
  drawMetaMateMark(ctx, cx - markSize / 2, cy - (isPortrait ? 260 : 175) - markSize / 2, markSize, false);

  // Eyebrow pill
  const eyeP = easeOutExpo((p - 0.08) / 0.25);
  ctx.save();
  ctx.globalAlpha = eyeP;
  ctx.font = `700 ${isPortrait ? 22 : 18}px ui-monospace, SFMono-Regular, monospace`;
  ctx.fillStyle = '#FF7A2F';
  ctx.textAlign = 'center';
  ctx.fillText(scene.eyebrow, cx, cy - (isPortrait ? 110 : 62) + (1 - eyeP) * 20);
  ctx.restore();

  // Big Kinetic Editorial Headline
  const headP = easeOutExpo((p - 0.14) / 0.32);
  ctx.save();
  ctx.globalAlpha = headP;
  const headSize = isPortrait ? 78 : 82;
  ctx.font = `800 ${headSize}px Inter, -apple-system, BlinkMacSystemFont, sans-serif`;
  ctx.fillStyle = '#FFFFFF';
  const maxW = isPortrait ? w - 120 : 1340;
  const usedH = drawWrappedText(ctx, scene.headline, cx, cy + (isPortrait ? 10 : 32) + (1 - headP) * 32, maxW, headSize * 1.12);

  // Warm orange accent bar sweeping underneath
  const barP = easeOutExpo((p - 0.32) / 0.3);
  const barW = (isPortrait ? 280 : 360) * barP;
  roundRectPath(ctx, cx - barW / 2, cy + usedH + (isPortrait ? 8 : 26), barW, 8, 4);
  ctx.fillStyle = '#FF6B1A';
  ctx.fill();

  // Subheadline reveal
  const subP = easeOutExpo((p - 0.42) / 0.3);
  ctx.globalAlpha = subP;
  ctx.font = `500 ${isPortrait ? 36 : 32}px Inter, -apple-system, sans-serif`;
  ctx.fillStyle = '#A1A1AA';
  ctx.fillText(scene.subheadline, cx, cy + usedH + (isPortrait ? 84 : 92) + (1 - subP) * 18);
  ctx.restore();
}

// ===========================================================================
// SCENE 2: REAL METAMATE PRODUCT INTELLIGENCE — INSTANT DOMAIN CRAWL
// ===========================================================================
function renderInstantLearnScene(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  scene: PromoSceneConfig,
  p: number,
  t: number,
  isPortrait: boolean,
  isSquare: boolean
) {
  const cx = w / 2;
  const topY = isPortrait ? 185 : 102;

  // Crisp Editorial Header
  ctx.textAlign = 'center';
  ctx.font = `700 ${isPortrait ? 20 : 15}px ui-monospace, monospace`;
  ctx.fillStyle = '#FF6B1A';
  ctx.fillText(scene.eyebrow, cx, topY);

  ctx.font = `800 ${isPortrait ? 58 : isSquare ? 52 : 54}px Inter, -apple-system, sans-serif`;
  ctx.fillStyle = '#0A0A0A';
  const headH = drawWrappedText(ctx, scene.headline, cx, topY + (isPortrait ? 68 : 58), w - 120, isPortrait ? 66 : 60);

  // App Mockup Window — MetaMate Product Intelligence
  const cardEnter = easeOutExpo((p - 0.06) / 0.28);
  const winW = isPortrait ? w - 96 : isSquare ? w - 120 : 1420;
  const winH = isPortrait ? 1020 : isSquare ? 610 : 620;
  const winX = (w - winW) / 2;
  const winY = topY + headH + (isPortrait ? 54 : 30) + (1 - cardEnter) * 55;

  ctx.save();
  ctx.shadowColor = 'rgba(10, 10, 10, 0.14)';
  ctx.shadowBlur = 50;
  ctx.shadowOffsetY = 24;
  roundRectPath(ctx, winX, winY, winW, winH, 24);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.restore();

  roundRectPath(ctx, winX, winY, winW, winH, 24);
  ctx.strokeStyle = '#E5E5E5';
  ctx.lineWidth = 2;
  ctx.stroke();

  // Window Chrome Header
  ctx.save();
  roundRectPath(ctx, winX, winY, winW, 56, 24);
  ctx.fillStyle = '#F7F7F7';
  ctx.fill();
  ctx.fillRect(winX, winY + 34, winW, 22);
  ctx.strokeStyle = '#EAEAEA';
  ctx.beginPath();
  ctx.moveTo(winX, winY + 56);
  ctx.lineTo(winX + winW, winY + 56);
  ctx.stroke();

  ['#EF4444', '#F59E0B', '#22C55E'].forEach((c, idx) => {
    ctx.beginPath();
    ctx.arc(winX + 28 + idx * 22, winY + 28, 6.5, 0, Math.PI * 2);
    ctx.fillStyle = c;
    ctx.fill();
  });

  ctx.font = `600 16px ui-monospace, monospace`;
  ctx.fillStyle = '#525252';
  ctx.textAlign = 'center';
  ctx.fillText('MetaMate · Automatic Product Intelligence Engine', winX + winW / 2, winY + 34);
  ctx.restore();

  // Animated URL Input typing "https://stripe.com"
  const innerX = winX + 36;
  const innerW = winW - 72;
  const urlBarY = winY + 86;
  const urlBarH = 68;
  roundRectPath(ctx, innerX, urlBarY, innerW, urlBarH, 14);
  ctx.fillStyle = '#FAFAFA';
  ctx.fill();
  ctx.strokeStyle = p > 0.24 ? '#FF6B1A' : '#D4D4D4';
  ctx.lineWidth = 2.5;
  ctx.stroke();

  const fullUrl = 'https://stripe.com';
  const typedLen = Math.floor(clamp01((p - 0.08) / 0.22) * fullUrl.length);
  const shownUrl = fullUrl.slice(0, typedLen);
  ctx.font = `600 24px ui-monospace, monospace`;
  ctx.fillStyle = '#0A0A0A';
  ctx.textAlign = 'left';
  ctx.fillText(shownUrl + (p < 0.35 && Math.floor(t * 6) % 2 === 0 ? '|' : ''), innerX + 24, urlBarY + 42);

  // Crawl Button on right of URL bar
  const btnW = 210;
  roundRectPath(ctx, innerX + innerW - btnW - 10, urlBarY + 10, btnW, urlBarH - 20, 10);
  ctx.fillStyle = p > 0.34 ? '#0A0A0A' : '#FF6B1A';
  ctx.fill();
  ctx.font = `700 17px Inter, sans-serif`;
  ctx.fillStyle = '#FFFFFF';
  ctx.textAlign = 'center';
  ctx.fillText(p > 0.52 ? '✓ Indexed Live' : p > 0.3 ? 'Crawling...' : 'Learn Domain', innerX + innerW - btnW / 2 - 10, urlBarY + 40);

  // Live Crawl Progress Bar
  const crawlP = easeOutExpo((p - 0.28) / 0.26);
  const progY = urlBarY + urlBarH + 22;
  roundRectPath(ctx, innerX, progY, innerW, 10, 5);
  ctx.fillStyle = '#EEEEEE';
  ctx.fill();
  if (crawlP > 0) {
    roundRectPath(ctx, innerX, progY, innerW * crawlP, 10, 5);
    ctx.fillStyle = '#FF6B1A';
    ctx.fill();
  }

  // Extracted Structured Intelligence Cards popping in
  const cards = [
    { tag: 'COMPANY PROFILE', title: 'Stripe Financial Infrastructure', body: 'Global payments, billing, Connect & Checkout APIs extracted live.' },
    { tag: 'VERIFIED RAG CHUNKS', title: '24 Knowledge Chunks Ready', body: 'Vector embeddings & live citations active for zero-hallucination Q&A.' },
    { tag: 'PRICING & PLANS', title: 'Transparent Billing Rules', body: 'Pay-as-you-go & custom enterprise tiers indexed with guardrails.' },
    { tag: 'LIVE DEMO READY', title: 'Auto-Matched Modules', body: 'MetaMate is ready to answer objections & demo workflows live.' },
  ];

  const cols = isPortrait ? 1 : 2;
  const gap = 22;
  const cardW = (innerW - gap * (cols - 1)) / cols;
  const cardH = isPortrait ? 172 : 168;
  const startGridY = progY + 34;

  cards.forEach((c, idx) => {
    const cp = easeOutBack((p - (0.38 + idx * 0.08)) / 0.22);
    if (cp <= 0.01) return;
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const cxCard = innerX + col * (cardW + gap);
    const cyCard = startGridY + row * (cardH + gap) + (1 - clamp01(cp)) * 28;

    ctx.save();
    ctx.globalAlpha = clamp01(cp);
    roundRectPath(ctx, cxCard, cyCard, cardW, cardH, 16);
    ctx.fillStyle = idx === 1 ? '#0A0A0A' : '#FAFAFA';
    ctx.fill();
    ctx.strokeStyle = idx === 1 ? '#0A0A0A' : '#E5E5E5';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.textAlign = 'left';
    ctx.font = `700 13px ui-monospace, monospace`;
    ctx.fillStyle = '#FF6B1A';
    ctx.fillText(c.tag, cxCard + 22, cyCard + 36);

    ctx.font = `700 ${isPortrait ? 26 : 23}px Inter, sans-serif`;
    ctx.fillStyle = idx === 1 ? '#FFFFFF' : '#0A0A0A';
    ctx.fillText(c.title, cxCard + 22, cyCard + 74);

    ctx.font = `400 ${isPortrait ? 20 : 17}px Inter, sans-serif`;
    ctx.fillStyle = idx === 1 ? '#D4D4D8' : '#525252';
    drawWrappedText(ctx, c.body, cxCard + 22, cyCard + 108, cardW - 44, isPortrait ? 27 : 24, 'left');
    ctx.restore();
  });
}

// ===========================================================================
// SCENE 3: LIVE MEETING & REAL SOFTWARE DEMO (LEDGERLY INVOICES + VOICE WAVE)
// ===========================================================================
function renderLiveMeetDemoScene(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  scene: PromoSceneConfig,
  p: number,
  t: number,
  isPortrait: boolean,
  isSquare: boolean
) {
  const cx = w / 2;
  const topY = isPortrait ? 185 : 98;

  ctx.textAlign = 'center';
  ctx.font = `700 ${isPortrait ? 20 : 15}px ui-monospace, monospace`;
  ctx.fillStyle = '#FF6B1A';
  ctx.fillText(scene.eyebrow, cx, topY);

  ctx.font = `800 ${isPortrait ? 56 : isSquare ? 48 : 52}px Inter, sans-serif`;
  ctx.fillStyle = '#0A0A0A';
  const headH = drawWrappedText(ctx, scene.headline, cx, topY + (isPortrait ? 66 : 56), w - 120, isPortrait ? 64 : 58);

  // Main Live Meeting Browser Frame
  const winW = isPortrait ? w - 84 : isSquare ? w - 100 : 1500;
  const winH = isPortrait ? 1050 : isSquare ? 620 : 640;
  const winX = (w - winW) / 2;
  const winY = topY + headH + (isPortrait ? 44 : 26);

  ctx.save();
  ctx.shadowColor = 'rgba(255, 107, 26, 0.16)';
  ctx.shadowBlur = 70;
  ctx.shadowOffsetY = 20;
  roundRectPath(ctx, winX, winY, winW, winH, 24);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.restore();

  roundRectPath(ctx, winX, winY, winW, winH, 24);
  ctx.strokeStyle = '#E5E5E5';
  ctx.lineWidth = 2;
  ctx.stroke();

  // Top Google Meet Bar
  ctx.save();
  roundRectPath(ctx, winX, winY, winW, 56, 24);
  ctx.fillStyle = '#F8F8F8';
  ctx.fill();
  ctx.fillRect(winX, winY + 34, winW, 22);
  ctx.strokeStyle = '#EAEAEA';
  ctx.beginPath();
  ctx.moveTo(winX, winY + 56);
  ctx.lineTo(winX + winW, winY + 56);
  ctx.stroke();

  ctx.textAlign = 'left';
  ctx.font = `600 16px ui-monospace, monospace`;
  ctx.fillStyle = '#525252';
  ctx.fillText('meet.google.com/acme-discovery', winX + 30, winY + 35);

  // LIVE pulsing badge
  roundRectPath(ctx, winX + winW - 110, winY + 14, 82, 28, 14);
  ctx.fillStyle = 'rgba(255, 107, 26, 0.14)';
  ctx.fill();
  ctx.beginPath();
  ctx.arc(winX + winW - 92, winY + 28, 5, 0, Math.PI * 2);
  ctx.fillStyle = '#FF6B1A';
  ctx.fill();
  ctx.font = `700 13px ui-monospace, monospace`;
  ctx.fillStyle = '#FF6B1A';
  ctx.fillText('LIVE', winX + winW - 78, winY + 33);
  ctx.restore();

  // Split Layout: Left = Live Interactive App (Ledgerly Invoices), Right = MetaMate Voice Agent Panel
  const splitVertical = isPortrait;
  const pad = 28;
  const appX = winX + pad;
  const appY = winY + 76;
  const appW = splitVertical ? winW - pad * 2 : (winW - pad * 3) * 0.64;
  const appH = splitVertical ? 540 : winH - 104;

  // App Panel Background
  roundRectPath(ctx, appX, appY, appW, appH, 16);
  ctx.fillStyle = '#FAFAFA';
  ctx.fill();
  ctx.strokeStyle = '#E5E5E5';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.textAlign = 'left';
  ctx.font = `700 22px Inter, sans-serif`;
  ctx.fillStyle = '#0A0A0A';
  ctx.fillText('Ledgerly / Invoices', appX + 24, appY + 42);

  ctx.font = `600 14px ui-monospace, monospace`;
  ctx.fillStyle = '#737373';
  ctx.fillText('LIVE DEMO ENVIRONMENT · NON-DESTRUCTIVE MODE', appX + 24, appY + 66);

  const rows = [
    { id: 'INV-2041', vendor: 'Northwind Logistics', amount: '$14,200', status: 'Matched' },
    { id: 'INV-2042', vendor: 'Lumen Cloud Inc.', amount: '$8,450', status: 'Matched' },
    { id: 'INV-2043', vendor: 'Brightline Media', amount: '$22,900', status: 'Duplicate' },
    { id: 'INV-2044', vendor: 'Cobalt Systems', amount: '$6,180', status: 'Pending' },
  ];

  const rowClicked = p > 0.42;
  rows.forEach((row, idx) => {
    const ry = appY + 92 + idx * 78;
    const isTarget = idx === 2;
    const active = isTarget && rowClicked;

    roundRectPath(ctx, appX + 20, ry, appW - 40, 64, 12);
    ctx.fillStyle = active ? '#FFF4ED' : '#FFFFFF';
    ctx.fill();
    ctx.strokeStyle = active ? '#FF6B1A' : '#E5E5E5';
    ctx.lineWidth = active ? 2.5 : 1.5;
    ctx.stroke();

    ctx.font = `700 17px ui-monospace, monospace`;
    ctx.fillStyle = '#0A0A0A';
    ctx.fillText(row.id, appX + 38, ry + 38);

    ctx.font = `600 18px Inter, sans-serif`;
    ctx.fillStyle = '#262626';
    ctx.fillText(row.vendor, appX + 165, ry + 38);

    ctx.font = `700 18px ui-monospace, monospace`;
    ctx.fillStyle = '#0A0A0A';
    ctx.textAlign = 'right';
    ctx.fillText(row.amount, appX + appW - 155, ry + 38);

    // Status pill
    const pillX = appX + appW - 138;
    roundRectPath(ctx, pillX, ry + 18, 102, 28, 14);
    ctx.fillStyle = isTarget ? 'rgba(255, 107, 26, 0.16)' : '#F0FDF4';
    ctx.fill();
    ctx.font = `700 13px Inter, sans-serif`;
    ctx.fillStyle = isTarget ? '#EA580C' : '#15803D';
    ctx.textAlign = 'center';
    ctx.fillText(row.status, pillX + 51, ry + 37);
    ctx.textAlign = 'left';
  });

  // Animated MetaMate AI Cursor gliding smoothly onto INV-2043
  const cursorP = easeInOutCubic((p - 0.15) / 0.3);
  const startCX = appX + appW * 0.25;
  const startCY = appY + 120;
  const targetCX = appX + appW * 0.56;
  const targetCY = appY + 92 + 2 * 78 + 32;
  const curX = startCX + (targetCX - startCX) * cursorP;
  const curY = startCY + (targetCY - startCY) * cursorP;

  // Click ripple ring when MetaMate clicks INV-2043
  if (rowClicked) {
    const rip = clamp01((p - 0.42) / 0.18);
    ctx.beginPath();
    ctx.arc(targetCX, targetCY, 12 + rip * 36, 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(255, 107, 26, ${(1 - rip) * 0.85})`;
    ctx.lineWidth = 3;
    ctx.stroke();
  }

  // Cursor pointer triangle + MetaMate label pill
  ctx.save();
  ctx.fillStyle = '#FF6B1A';
  ctx.beginPath();
  ctx.moveTo(curX, curY);
  ctx.lineTo(curX + 18, curY + 10);
  ctx.lineTo(curX + 7, curY + 21);
  ctx.closePath();
  ctx.fill();

  roundRectPath(ctx, curX + 16, curY + 16, 250, 34, 17);
  ctx.fillStyle = '#0A0A0A';
  ctx.fill();
  ctx.font = `600 13px Inter, sans-serif`;
  ctx.fillStyle = '#FFFFFF';
  ctx.fillText(rowClicked ? 'MetaMate · opening rule editor' : 'MetaMate · inspecting invoice', curX + 30, curY + 38);
  ctx.restore();

  // Right (or Bottom on Portrait) MetaMate Live Speaking Panel
  const agentX = splitVertical ? appX : appX + appW + pad;
  const agentY = splitVertical ? appY + appH + 24 : appY;
  const agentW = splitVertical ? appW : winW - appW - pad * 3;
  const agentH = splitVertical ? winH - appH - 124 : appH;

  roundRectPath(ctx, agentX, agentY, agentW, agentH, 16);
  ctx.fillStyle = '#0A0A0A';
  ctx.fill();

  // Agent Header + Speaking Pulse
  drawMetaMateMark(ctx, agentX + 24, agentY + 24, 46, false);
  ctx.textAlign = 'left';
  ctx.font = `700 21px Inter, sans-serif`;
  ctx.fillStyle = '#FFFFFF';
  ctx.fillText('MetaMate AI', agentX + 84, agentY + 45);
  ctx.font = `600 13px ui-monospace, monospace`;
  ctx.fillStyle = '#FF7A2F';
  ctx.fillText('SALES ENGINEER · SPEAKING LIVE', agentX + 84, agentY + 66);

  // Live Animated Audio Waveform Bars
  const waveY = agentY + 115;
  const barCount = 24;
  const waveW = agentW - 48;
  const bw = (waveW - (barCount - 1) * 6) / barCount;
  for (let i = 0; i < barCount; i++) {
    const amp = 0.25 + 0.75 * Math.abs(Math.sin(t * 7.5 + i * 0.52) * Math.cos(t * 3.1 + i * 0.27));
    const bh = 12 + amp * 54;
    roundRectPath(ctx, agentX + 24 + i * (bw + 6), waveY + (66 - bh) / 2, bw, bh, bw / 2);
    ctx.fillStyle = i % 3 === 0 ? '#FF6B1A' : '#FFFFFF';
    ctx.fill();
  }

  // Spoken Live Transcript Bubble
  const bubbleY = waveY + 90;
  roundRectPath(ctx, agentX + 24, bubbleY, agentW - 48, 128, 14);
  ctx.fillStyle = 'rgba(255,255,255,0.07)';
  ctx.fill();
  ctx.font = `500 ${isPortrait ? 19 : 17}px Inter, sans-serif`;
  ctx.fillStyle = '#F4F4F5';
  drawWrappedText(
    ctx,
    '"I spotted INV-2043 flagged as a duplicate. Let me open the reconciliation rule right here so you can see how auto-matching prevents double payouts."',
    agentX + 40,
    bubbleY + 34,
    agentW - 80,
    26,
    'left'
  );

  // Floating Lead Score Metric Pill inside Agent Panel
  const pillY = agentY + agentH - 76;
  roundRectPath(ctx, agentX + 24, pillY, agentW - 48, 52, 12);
  ctx.fillStyle = 'rgba(255, 107, 26, 0.15)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 107, 26, 0.4)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.font = `700 15px ui-monospace, monospace`;
  ctx.fillStyle = '#FF8A4C';
  ctx.fillText('DEMO FLOW 3/5 · BUYING SIGNAL DETECTED', agentX + 42, pillY + 32);
}

// ===========================================================================
// SCENE 4: AI MEETING REPORTS & EXECUTIVE ANALYTICS DASHBOARD
// ===========================================================================
function renderReportsBiScene(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  scene: PromoSceneConfig,
  p: number,
  _t: number,
  isPortrait: boolean,
  isSquare: boolean
) {
  const cx = w / 2;
  const topY = isPortrait ? 185 : 98;

  ctx.textAlign = 'center';
  ctx.font = `700 ${isPortrait ? 20 : 15}px ui-monospace, monospace`;
  ctx.fillStyle = '#FF6B1A';
  ctx.fillText(scene.eyebrow, cx, topY);

  ctx.font = `800 ${isPortrait ? 56 : isSquare ? 48 : 52}px Inter, sans-serif`;
  ctx.fillStyle = '#0A0A0A';
  const headH = drawWrappedText(ctx, scene.headline, cx, topY + (isPortrait ? 66 : 56), w - 120, isPortrait ? 64 : 58);

  const winW = isPortrait ? w - 84 : isSquare ? w - 100 : 1480;
  const winH = isPortrait ? 1020 : isSquare ? 610 : 630;
  const winX = (w - winW) / 2;
  const winY = topY + headH + (isPortrait ? 48 : 28);

  ctx.save();
  ctx.shadowColor = 'rgba(10, 10, 10, 0.12)';
  ctx.shadowBlur = 50;
  ctx.shadowOffsetY = 20;
  roundRectPath(ctx, winX, winY, winW, winH, 24);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.restore();
  roundRectPath(ctx, winX, winY, winW, winH, 24);
  ctx.strokeStyle = '#E5E5E5';
  ctx.lineWidth = 2;
  ctx.stroke();

  // Top KPI Strip with live count-up animation
  const countP = easeOutExpo(p / 0.55);
  const kpis = [
    { label: 'LEAD SCORE', value: `${Math.round(82 * countP)}`, delta: '+6 pts' },
    { label: 'AI DEMO SUCCESS', value: `${Math.round(94 * countP)}%`, delta: 'Live verified' },
    { label: 'CONVERSION LIFT', value: `${(3.4 * countP).toFixed(1)}×`, delta: 'vs calendar wait' },
  ];

  const pad = 32;
  const kpiGap = 20;
  const kpiW = (winW - pad * 2 - kpiGap * 2) / 3;
  const kpiY = winY + pad;
  const kpiH = isPortrait ? 156 : 142;

  kpis.forEach((k, idx) => {
    const kx = winX + pad + idx * (kpiW + kpiGap);
    roundRectPath(ctx, kx, kpiY, kpiW, kpiH, 16);
    ctx.fillStyle = idx === 0 ? '#0A0A0A' : '#FAFAFA';
    ctx.fill();
    ctx.strokeStyle = idx === 0 ? '#0A0A0A' : '#E5E5E5';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.textAlign = 'left';
    ctx.font = `700 13px ui-monospace, monospace`;
    ctx.fillStyle = idx === 0 ? '#FF7A2F' : '#737373';
    ctx.fillText(k.label, kx + 22, kpiY + 34);

    ctx.font = `800 ${isPortrait ? 48 : 46}px Inter, sans-serif`;
    ctx.fillStyle = idx === 0 ? '#FFFFFF' : '#0A0A0A';
    ctx.fillText(k.value, kx + 22, kpiY + 94);

    ctx.font = `600 14px Inter, sans-serif`;
    ctx.fillStyle = '#FF6B1A';
    ctx.fillText(k.delta, kx + 22, kpiY + 124);
  });

  // Lower Section: Left = Animated Conversion Chart, Right = Auto-Generated Executive Report Card
  const lowerY = kpiY + kpiH + 26;
  const lowerH = winH - kpiH - pad * 2 - 26;
  const chartW = isPortrait ? winW - pad * 2 : (winW - pad * 3) * 0.52;
  const chartH = isPortrait ? lowerH * 0.45 : lowerH;

  roundRectPath(ctx, winX + pad, lowerY, chartW, chartH, 16);
  ctx.fillStyle = '#FAFAFA';
  ctx.fill();
  ctx.strokeStyle = '#E5E5E5';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.textAlign = 'left';
  ctx.font = `700 18px Inter, sans-serif`;
  ctx.fillStyle = '#0A0A0A';
  ctx.fillText('Monthly Qualified Demos & Pipeline Velocity', winX + pad + 24, lowerY + 38);

  const barVals = [0.32, 0.44, 0.56, 0.68, 0.84, 0.96];
  const barLabels = ['Oct', 'Nov', 'Dec', 'Jan', 'Feb', 'Mar'];
  const chartInnerW = chartW - 64;
  const barSpacing = 22;
  const singleBarW = (chartInnerW - barSpacing * (barVals.length - 1)) / barVals.length;
  const maxBarH = chartH - 110;

  barVals.forEach((val, idx) => {
    const bp = easeOutExpo((p - (0.14 + idx * 0.05)) / 0.35);
    const bh = maxBarH * val * bp;
    const bx = winX + pad + 32 + idx * (singleBarW + barSpacing);
    const by = lowerY + chartH - 42 - bh;

    roundRectPath(ctx, bx, by, singleBarW, Math.max(8, bh), 10);
    ctx.fillStyle = idx === barVals.length - 1 ? '#FF6B1A' : '#0A0A0A';
    ctx.fill();

    ctx.textAlign = 'center';
    ctx.font = `600 14px ui-monospace, monospace`;
    ctx.fillStyle = '#737373';
    ctx.fillText(barLabels[idx], bx + singleBarW / 2, lowerY + chartH - 16);
  });

  // Report Ready Brief Card
  const repX = isPortrait ? winX + pad : winX + pad * 2 + chartW;
  const repY = isPortrait ? lowerY + chartH + 22 : lowerY;
  const repW = isPortrait ? winW - pad * 2 : winW - chartW - pad * 3;
  const repH = isPortrait ? lowerH - chartH - 22 : lowerH;

  roundRectPath(ctx, repX, repY, repW, repH, 16);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.strokeStyle = '#0A0A0A';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.textAlign = 'left';
  ctx.font = `700 13px ui-monospace, monospace`;
  ctx.fillStyle = '#FF6B1A';
  ctx.fillText('AUTO-GENERATED EXECUTIVE REPORT · PDF READY', repX + 24, repY + 36);

  ctx.font = `700 23px Inter, sans-serif`;
  ctx.fillStyle = '#0A0A0A';
  ctx.fillText('Acme Corp — Discovery & Live Demo', repX + 24, repY + 72);

  const bullets = [
    'Buying Signal: Requested multi-entity SSO rollout in Q2',
    'Objection Handled: Explained SOC2 & non-destructive guardrails',
    'Next Step: Draft follow-up email queued for human approval',
  ];

  bullets.forEach((b, idx) => {
    const bp = easeOutExpo((p - (0.34 + idx * 0.1)) / 0.25);
    const by = repY + 114 + idx * 72;
    ctx.save();
    ctx.globalAlpha = bp;
    roundRectPath(ctx, repX + 24, by, repW - 48, 56, 10);
    ctx.fillStyle = '#FAFAFA';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(repX + 44, by + 28, 5, 0, Math.PI * 2);
    ctx.fillStyle = '#FF6B1A';
    ctx.fill();
    ctx.font = `500 16px Inter, sans-serif`;
    ctx.fillStyle = '#171717';
    drawWrappedText(ctx, b, repX + 60, by + 33, repW - 96, 22, 'left');
    ctx.restore();
  });
}

// ===========================================================================
// SCENE 5: HUMAN-IN-THE-LOOP GOVERNANCE PANEL
// ===========================================================================
function renderGovernanceScene(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  scene: PromoSceneConfig,
  p: number,
  isPortrait: boolean
) {
  const cx = w / 2;
  const topY = isPortrait ? 220 : 128;

  ctx.textAlign = 'center';
  ctx.font = `700 ${isPortrait ? 20 : 16}px ui-monospace, monospace`;
  ctx.fillStyle = '#FF7A2F';
  ctx.fillText(scene.eyebrow, cx, topY);

  ctx.font = `800 ${isPortrait ? 66 : 64}px Inter, sans-serif`;
  ctx.fillStyle = '#FFFFFF';
  const headH = drawWrappedText(ctx, scene.headline, cx, topY + 76, w - 140, isPortrait ? 76 : 72);

  const cards = [
    { title: 'Transparent AI Identity', desc: 'Always introduces itself openly as an AI participant.' },
    { title: 'No Prices, No Promises', desc: 'Never invents custom discounts or confirms contracts.' },
    { title: 'Human Approval Queue', desc: 'Draft emails and commercial terms require your sign-off.' },
    { title: 'Full Audit Trail', desc: 'Every transcript, click, and action is logged end-to-end.' },
  ];

  const cols = isPortrait ? 1 : 2;
  const boxW = isPortrait ? w - 110 : 1320;
  const gap = 26;
  const cardW = (boxW - gap * (cols - 1)) / cols;
  const cardH = isPortrait ? 186 : 190;
  const startX = (w - boxW) / 2;
  const startY = topY + headH + (isPortrait ? 80 : 68);

  cards.forEach((card, idx) => {
    const cp = easeOutBack((p - (0.14 + idx * 0.11)) / 0.25);
    if (cp <= 0.01) return;
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const x = startX + col * (cardW + gap);
    const y = startY + row * (cardH + gap) + (1 - clamp01(cp)) * 30;

    ctx.save();
    ctx.globalAlpha = clamp01(cp);
    roundRectPath(ctx, x, y, cardW, cardH, 20);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.055)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Glowing Orange Check Circle
    ctx.beginPath();
    ctx.arc(x + 42, y + 48, 16, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255, 107, 26, 0.2)';
    ctx.fill();
    ctx.strokeStyle = '#FF6B1A';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(x + 35, y + 48);
    ctx.lineTo(x + 40, y + 53);
    ctx.lineTo(x + 50, y + 42);
    ctx.stroke();

    ctx.textAlign = 'left';
    ctx.font = `700 ${isPortrait ? 28 : 26}px Inter, sans-serif`;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(card.title, x + 72, y + 57);

    ctx.font = `400 ${isPortrait ? 22 : 20}px Inter, sans-serif`;
    ctx.fillStyle = '#A1A1AA';
    drawWrappedText(ctx, card.desc, x + 72, y + 100, cardW - 96, 30, 'left');
    ctx.restore();
  });
}

// ===========================================================================
// SCENE 6: HIGH-CONVERTING SOCIAL AD CTA OUTRO
// ===========================================================================
function renderOutroScene(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  scene: PromoSceneConfig,
  p: number,
  t: number,
  isPortrait: boolean
) {
  const cx = w / 2;
  const cy = h * 0.46;

  // Big MetaMate Mark + Wordmark Lockup
  const pop = easeOutBack(p / 0.3);
  const markSize = (isPortrait ? 128 : 112) * pop;
  drawMetaMateMark(ctx, cx - markSize / 2, cy - (isPortrait ? 250 : 195) - markSize / 2, markSize, true);

  ctx.textAlign = 'center';
  ctx.font = `800 ${isPortrait ? 76 : 74}px Inter, -apple-system, sans-serif`;
  ctx.fillStyle = '#0A0A0A';
  const headH = drawWrappedText(ctx, scene.headline, cx, cy - (isPortrait ? 45 : 22), w - 130, isPortrait ? 86 : 82);

  // Signature Warm Orange Underline Highlight
  const lineW = (isPortrait ? 320 : 420) * easeOutExpo((p - 0.16) / 0.3);
  roundRectPath(ctx, cx - lineW / 2, cy - (isPortrait ? 45 : 22) + headH - 12, lineW, 10, 5);
  ctx.fillStyle = '#FF6B1A';
  ctx.fill();

  // Animated CTA Pill Button
  const ctaP = easeOutBack((p - 0.28) / 0.28);
  const pulse = 1 + Math.sin(t * 5.2) * 0.018;
  const btnW = (isPortrait ? 520 : 460) * ctaP * pulse;
  const btnH = (isPortrait ? 92 : 82) * ctaP * pulse;
  const btnY = cy + headH + (isPortrait ? 58 : 48);

  ctx.save();
  ctx.shadowColor = 'rgba(255, 107, 26, 0.35)';
  ctx.shadowBlur = 36;
  ctx.shadowOffsetY = 12;
  roundRectPath(ctx, cx - btnW / 2, btnY, btnW, btnH, btnH / 2);
  ctx.fillStyle = '#0A0A0A';
  ctx.fill();
  ctx.restore();

  if (ctaP > 0.3) {
    ctx.font = `700 ${isPortrait ? 30 : 26}px Inter, sans-serif`;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText('Launch MetaMate Live  →', cx, btnY + btnH / 2 + 10);
  }

  ctx.font = `600 ${isPortrait ? 26 : 22}px ui-monospace, monospace`;
  ctx.fillStyle = '#737373';
  ctx.fillText(scene.subheadline, cx, btnY + btnH + 62);
}
