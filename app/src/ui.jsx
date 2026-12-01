// Shared controls for the playback bar, the Dashboard, the Event Lab and the Inflections / Miniaudits editors. Styles: ui.css
// (imported by main.jsx, not here, so the Node bundles of App.jsx never see a stylesheet).
// Toggles are <button>s, not checkboxes: the app's Space / arrow shortcuts skip INPUTs, and
// a clicked toggle must not take them over.
import React from 'react';

const cx = (...a) => a.filter(Boolean).join(' ');

const PATHS = {
  play: 'M7 4.5v15l12.5-7.5z',
  pause: 'M6.5 4.5h4v15h-4zM13.5 4.5h4v15h-4z',
  reverse: 'M11.5 5v14L2 12zM21.5 5v14L12 12z',
  prev: 'M19 5v14L8 12zM5 5h2.5v14H5z',
  next: 'M5 5v14l11-7zM16.5 5H19v14h-2.5z',
  left: 'M15.5 4.5 8 12l7.5 7.5 1.6-1.6L11.2 12l5.9-5.9z',
  right: 'M8.5 4.5 16 12l-7.5 7.5-1.6-1.6 5.9-5.9-5.9-5.9z',
  up: 'M4.5 15.5 12 8l7.5 7.5-1.6 1.6-5.9-5.9-5.9 5.9z',
  down: 'M4.5 8.5 12 16l7.5-7.5-1.6-1.6-5.9 5.9-5.9-5.9z',
  expand: 'M4 4h7v2.2H7.8l4 4-1.6 1.6-4-4V11H4zM20 20h-7v-2.2h3.2l-4-4 1.6-1.6 4 4V13H20z',
  close: 'M6.2 4.6 12 10.4l5.8-5.8 1.6 1.6-5.8 5.8 5.8 5.8-1.6 1.6-5.8-5.8-5.8 5.8-1.6-1.6 5.8-5.8-5.8-5.8z',
  music: 'M9 4.5 20 2.5v13.2a3.2 3.2 0 1 1-2-3V7L11 8.3v9.4a3.2 3.2 0 1 1-2-3z',
  copy: 'M8 3h12v13H8zM10 5v9h8V5zM4 8h2v10h10v2H4z',
  plus: 'M10.9 4.5h2.2v6.4h6.4v2.2h-6.4v6.4h-2.2v-6.4H4.5v-2.2h6.4z',
};
export const Icon = ({ name }) => (
  <svg className="ui-icon" fillRule="evenodd" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d={PATHS[name]}/></svg>
);

// `on` makes it a toggle (aria-pressed); `icon` alone needs `label`.
export function Btn({ on, tone, variant, icon, label, className, children, ...rest }) {
  return (
    <button type="button" className={cx('ui-btn', icon && children == null && 'ui-btn-icon', className)}
      aria-pressed={on === undefined ? undefined : !!on} aria-label={label} data-tone={tone} data-variant={variant} {...rest}>
      {icon && <Icon name={icon}/>}{children}
    </button>
  );
}

// options: [{ value, label, title, tone, disabled, on }]. `on` per option overrides value
// matching, for groups where several can be on at once.
export function Seg({ label, options, value, onChange, title, className }) {
  return (
    <div role="group" aria-label={label} title={title} className={cx('ui-seg', className)}>
      {options.map(o => (
        <button key={String(o.value)} type="button" className="ui-seg-btn" aria-pressed={o.on ?? o.value === value}
          title={o.title} disabled={o.disabled} data-tone={o.tone} onClick={() => onChange(o.value)}>{o.label}</button>
      ))}
    </div>
  );
}

// Native range with a filled track. release: drop focus after the pointer lets go, so the
// arrow keys go back to seeking.
export function Range({ value, min = 0, max = 100, release, className, style, ...rest }) {
  const p = max > min ? Math.max(0, Math.min(1, (value - min) / (max - min))) : 0;
  const drop = release ? (e) => e.target.blur() : undefined;
  return <input type="range" className={cx('ui-range', className)} min={min} max={max} value={value}
    onMouseUp={drop} onTouchEnd={drop} style={{ ...style, '--p': p }} {...rest}/>;
}

const Text = ({ children, desc }) => <span className="ui-text"><span>{children}</span>{desc && <span className="ui-hint">{desc}</span>}</span>;

export const Switch = ({ on, onChange, children, desc, title }) => (
  <button type="button" role="switch" aria-checked={!!on} className="ui-switch" title={title} onClick={() => onChange(!on)}>
    <Text desc={desc}>{children}</Text><span className="ui-switch-track" aria-hidden="true"/>
  </button>
);

// One of a list of alternatives, with a line saying what it does.
export const Choice = ({ on, onClick, children, desc }) => (
  <button type="button" aria-pressed={!!on} className="ui-choice" onClick={onClick}>
    <span className="ui-choice-dot" aria-hidden="true"/><Text desc={desc}>{children}</Text>
  </button>
);

export const Section = ({ title, children }) => (
  <div role="group" aria-label={title} className="ui-section"><div className="ui-section-title">{title}</div>{children}</div>
);

// Button + native popover panel; popovertarget supplies aria-expanded, Esc and light dismiss.
// value: the current setting, shown on the button. active: it differs from the default.
export const Menu = ({ id, label, value, badge, active, title, className, children }) => (
  <>
    <button type="button" className={cx('ui-btn ui-menu-btn', className)} popovertarget={id} title={title} data-active={active ? '' : undefined}>
      <span>{label}</span>{value ? <span className="ui-menu-value">{value}</span> : null}{badge ? <span className="ui-badge">{badge}</span> : null}<Icon name="down"/>
    </button>
    <div id={id} popover="auto" role="group" aria-label={label} className="ui-menu">{children}</div>
  </>
);

export const Row = ({ label, title, children }) => (
  <div className="ui-row" title={title}><span className="ui-label">{label}</span><div className="ui-row-ctl">{children}</div></div>
);

// Exclude / Only + id list. Enter or blur applies, Esc clears.
export function IdFilter({ only, setOnly, draft, setDraft, value, apply, exclTitle, onlyTitle, title }) {
  return (
    <div className="ui-idfilter" data-active={value ? (only ? 'only' : 'exclude') : undefined}>
      <Seg label="Id filter mode" value={only} onChange={setOnly} options={[
        { value: false, label: 'Exclude', title: exclTitle, tone: 'red' },
        { value: true, label: 'Only', title: onlyTitle, tone: 'green' },
      ]}/>
      <input className="ui-input" aria-label="Event ids" value={draft} onChange={e => setDraft(e.target.value)} onBlur={() => apply(draft.trim())}
        onKeyDown={e => { if (e.key === 'Enter') apply(draft.trim()); else if (e.key === 'Escape') { setDraft(''); apply(''); } }}
        placeholder="Ids (planU, planP)" title={title}/>
    </div>
  );
}
