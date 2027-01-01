// Line chart for the Dashboard cards. Takes the recharts elements these charts were written with
// (LineChart, Line, XAxis, YAxis, ReferenceLine, Tooltip, Customized) and draws the same SVG in one
// pass: recharts re-derives its axes, ticks and layout on every playback frame, which cost more
// than everything else in the frame together. Only the props the Dashboard uses are supported.
import React, { useLayoutEffect, useRef, useState } from "react";

// Markers: LineChart reads their props and draws them, in the order they are written.
export const Line = () => null;
export const XAxis = () => null;
export const YAxis = () => null;
export const ReferenceLine = () => null;
export const Tooltip = () => null;
export const Customized = () => null;

// Linear scale with the parts of d3's interface the layers read: scale(v), domain(), range().
const linear = ([d0, d1], [r0, r1]) => {
  const k = d1 === d0 ? 0 : (r1 - r0) / (d1 - d0), c = d1 === d0 ? (r0 + r1) / 2 : r0;
  const s = (v) => c + (v - d0) * k;
  s.domain = () => [d0, d1];
  s.range = () => [r0, r1];
  return s;
};

// Monotone cubic path (d3's curveMonotoneX, as recharts' type="monotone"). A null value breaks the line.
const r2 = (v) => Math.round(v * 100) / 100;
const monotonePath = (data, key, xs, ys) => {
  let d = "", x = [], y = [];
  const flush = () => {
    const n = x.length;
    if (n > 1) {
      d += "M" + r2(x[0]) + "," + r2(y[0]);
      if (n === 2) d += "L" + r2(x[1]) + "," + r2(y[1]);
      else {
        // m0, m1: slopes at the ends of the segment being drawn.
        const end = (i, t) => { const h = x[i + 1] - x[i]; return h ? (3 * (y[i + 1] - y[i]) / h - t) / 2 : t; };
        let m0 = 0;
        for (let i = 0; i < n - 1; i++) {
          let m1;
          if (i < n - 2) {
            const h0 = x[i + 1] - x[i], h1 = x[i + 2] - x[i + 1];
            const s0 = (y[i + 1] - y[i]) / h0, s1 = (y[i + 2] - y[i + 1]) / h1, p = (s0 * h1 + s1 * h0) / (h0 + h1);
            m1 = ((s0 < 0 ? -1 : 1) + (s1 < 0 ? -1 : 1)) * Math.min(Math.abs(s0), Math.abs(s1), 0.5 * Math.abs(p)) || 0;
          } else m1 = end(i, m0);
          if (i === 0) m0 = end(0, m1);
          const dx = (x[i + 1] - x[i]) / 3;
          // Points under 2px apart: a straight segment looks the same and is a third of the path text.
          if (dx < 2 / 3) d += "L" + r2(x[i + 1]) + "," + r2(y[i + 1]);
          else d += "C" + r2(x[i] + dx) + "," + r2(y[i] + dx * m0) + "," + r2(x[i + 1] - dx) + "," + r2(y[i + 1] - dx * m1) + "," + r2(x[i + 1]) + "," + r2(y[i + 1]);
          m0 = m1;
        }
      }
    }
    x = []; y = [];
  };
  for (let i = 0; i < data.length; i++) {
    const v = data[i][key];
    if (v == null) { flush(); continue; }
    const px = xs(data[i].t), py = ys(v), last = x.length - 1;
    if (last >= 0 && px === x[last] && py === y[last]) continue;
    x.push(px); y.push(py);
  }
  flush();
  return d;
};

// Tooltip box: 10px right of and below the pointer, flipped when it would leave the plot.
const TooltipBox = ({ x, y, plot, children }) => {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const el = ref.current;
    const place = (at, size, lo, len) => Math.max(at + 10 + size > lo + len ? at - size - 10 : at + 10, lo);
    el.style.transform = `translate(${place(x, el.offsetWidth, plot.x, plot.w)}px, ${place(y, el.offsetHeight, plot.y, plot.h)}px)`;
  });
  return <div ref={ref} style={{ position: "absolute", left: 0, top: 0, zIndex: 1, whiteSpace: "nowrap", pointerEvents: "none" }}>{children}</div>;
};

export const LineChart = ({ width, height, data, margin, children }) => {
  const clipId = "dc" + React.useId().replace(/:/g, "");
  const [mouse, setMouse] = useState(null);   // pointer in chart pixels while over the plot
  const els = React.Children.toArray(children);
  const xAxis = els.find(e => e.type === XAxis).props, yAxis = els.find(e => e.type === YAxis).props;
  const tip = els.find(e => e.type === Tooltip);
  const plot = { x: margin.left + yAxis.width, y: margin.top };
  plot.w = width - plot.x - margin.right;
  plot.h = height - plot.y - margin.bottom - xAxis.height;
  if (!(plot.w > 0 && plot.h > 0)) return null;
  const xs = linear(xAxis.domain, [plot.x, plot.x + plot.w]), ys = linear(yAxis.domain, [plot.y + plot.h, plot.y]);
  const maps = { xAxisMap: { 0: { scale: xs } }, yAxisMap: { 0: { scale: ys } } };
  const clip = `url(#${clipId})`, bottom = plot.y + plot.h;

  // Hovered data point: the nearest one inside the window.
  let hit = null;
  if (tip && mouse) {
    let best = Infinity;
    for (const d of data) {
      if (d.t < xAxis.domain[0] || d.t > xAxis.domain[1]) continue;
      const dist = Math.abs(xs(d.t) - mouse.x);
      if (dist < best) { best = dist; hit = d; }
    }
  }
  const lines = els.filter(e => e.type === Line).map(e => e.props);
  const payload = hit ? lines.filter(l => hit[l.dataKey] != null).map(l => ({ dataKey: l.dataKey, name: l.name, color: l.stroke, value: hit[l.dataKey], payload: hit })) : [];

  const draw = (e, i) => {
    const p = e.props, key = e.key ?? i;
    if (e.type === Customized) return React.cloneElement(p.component, { key, ...maps });
    if (e.type === XAxis) return <line key={key} x1={plot.x} x2={plot.x + plot.w} y1={bottom} y2={bottom} stroke={p.axisLine.stroke}/>;
    if (e.type === ReferenceLine) {
      const { x, y, shape, ifOverflow } = p, at = x != null ? xs(x) : ys(y);
      const inside = x != null ? at >= plot.x && at <= plot.x + plot.w : at >= plot.y && at <= bottom;
      if (!inside) return null;
      const g = x != null ? { x1: at, y1: bottom, x2: at, y2: plot.y } : { x1: plot.x, y1: at, x2: plot.x + plot.w, y2: at };
      if (ifOverflow === "hidden") g.clipPath = clip;
      return shape ? <React.Fragment key={key}>{shape(g)}</React.Fragment>
        : <line key={key} {...g} stroke={p.stroke} strokeWidth={p.strokeWidth} strokeDasharray={p.strokeDasharray} strokeOpacity={p.strokeOpacity}/>;
    }
    if (e.type === Line) return (
      <React.Fragment key={key}>
        {/* Round joins: the default pointed ones grow and get cut off from frame to frame at near-vertical
            steps (audits), which shimmers while the chart moves. */}
        <path d={monotonePath(data, p.dataKey, xs, ys)} fill="none" stroke={p.stroke} strokeWidth={p.strokeWidth} strokeLinejoin="round" style={p.style} clipPath={clip}/>
        {hit && hit[p.dataKey] != null && <circle cx={xs(hit.t)} cy={ys(hit[p.dataKey])} r={4} fill={p.stroke} stroke="#fff" strokeWidth={2}/>}
      </React.Fragment>
    );
    if (e.type === Tooltip) return hit && <line key={key} x1={xs(hit.t)} x2={xs(hit.t)} y1={plot.y} y2={bottom} stroke="#ccc" pointerEvents="none"/>;
    return null;
  };

  const onMove = tip ? (e) => {
    const r = e.currentTarget.getBoundingClientRect(), k = r.width / width || 1;   // k: page zoom
    const x = (e.clientX - r.left) / k, y = (e.clientY - r.top) / k;
    setMouse(x >= plot.x && x <= plot.x + plot.w && y >= plot.y && y <= bottom ? { x, y } : null);
  } : undefined;
  return (
    <div style={{ position: "relative", width, height }} onMouseMove={onMove} onMouseLeave={tip ? () => setMouse(null) : undefined}>
      <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} style={{ display: "block" }}>
        <defs><clipPath id={clipId}><rect x={plot.x} y={plot.y} width={plot.w} height={plot.h}/></clipPath></defs>
        {els.map(draw)}
      </svg>
      {payload.length > 0 && <TooltipBox x={xs(hit.t)} y={mouse.y} plot={plot}>
        {React.cloneElement(tip.props.content, { active: true, payload, label: hit.t })}
      </TooltipBox>}
    </div>
  );
};
