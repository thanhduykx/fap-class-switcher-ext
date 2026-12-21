// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
globalThis.FapSwitcherStyles = `
  :host {
    all: initial;
    color-scheme: light dark;

    --ground: #eef5ff;
    --surface: #ffffff;
    --sunken: #f4f8fe;
    --line: #d6e3f5;
    --ink: #0f2350;
    --ink-soft: #546a8f;
    --heading: #0a3fb8;
    --action: #1463ff;
    --action-ink: #ffffff;
    --action-tint: #e6efff;
    --brand: linear-gradient(135deg, #1463ff 0%, #2f7dff 55%, #55a9ff 100%);
    --brand-ink: #ffffff;
    --spark: #ffc531;
    --ok: #12804a;
    --ok-tint: #e2f6eb;
    --warn: #8a5a00;
    --warn-tint: #fff3d6;
    --bad: #c0261d;
    --bad-tint: #fde9e7;
    --shadow: 0 1px 2px rgb(16 60 140 / 0.06), 0 6px 18px rgb(16 60 140 / 0.07);
    --shadow-lg: 0 2px 6px rgb(16 60 140 / 0.08), 0 18px 44px rgb(16 60 140 / 0.16);
  }
  /* Embedded in FAP's transfer page instead of floating over it. */
  :host(.inline-home) {
    display: block;
    margin: 0 0 20px;
  }
  @media (prefers-color-scheme: dark) {
    :host {
      --ground: #0b1426;
      --surface: #121d33;
      --sunken: #0e182b;
      --line: #23375c;
      --ink: #e6eeff;
      --ink-soft: #9fb2d6;
      --heading: #8fbaff;
      --action: #6aa6ff;
      --action-ink: #08142b;
      --action-tint: #17284a;
      --brand: linear-gradient(135deg, #1b4fc8 0%, #2a6cf0 55%, #3f8cff 100%);
      --brand-ink: #ffffff;
      --spark: #ffd25a;
      --ok: #74d39c;
      --ok-tint: #133224;
      --warn: #f0c266;
      --warn-tint: #352a13;
      --bad: #ff9d94;
      --bad-tint: #3f1f1e;
      --shadow: 0 1px 2px rgb(0 0 0 / 0.3), 0 6px 18px rgb(0 0 0 / 0.25);
      --shadow-lg: 0 2px 6px rgb(0 0 0 / 0.35), 0 18px 44px rgb(0 0 0 / 0.45);
    }
  }

  * { box-sizing: border-box; }
  button, input, select, textarea { font: inherit; color: inherit; }
  button { cursor: pointer; }
  button:disabled { cursor: not-allowed; opacity: 0.55; }
  h2, h3, p { margin: 0; }
  :focus-visible { outline: 2px solid var(--action); outline-offset: 2px; }

  .launcher, .panel {
    font-family: "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif;
    font-size: 14px;
    line-height: 1.4;
    color: var(--ink);
    font-variant-numeric: tabular-nums;
  }
  .launcher {
    position: fixed;
    right: 20px;
    bottom: 20px;
    z-index: 2147483640;
    display: inline-flex;
    align-items: center;
    gap: 8px;
    min-height: 46px;
    padding: 0 20px 0 16px;
    border: 0;
    border-radius: 999px;
    background: var(--brand);
    color: var(--brand-ink);
    font-weight: 700;
    box-shadow: 0 6px 18px rgb(20 99 255 / 0.38);
  }
  .launcher[hidden] { display: none; }
  .launcher:hover { filter: brightness(1.06); }
  .launcher svg { width: 20px; height: 20px; }

  .panel {
    container: panel / inline-size;
    width: 100vw;
    height: 100vh;
    height: 100dvh;
    max-width: none;
    max-height: none;
    margin: 0;
    padding: 0;
    border: 0;
    background:
      radial-gradient(900px 320px at 100% 0%, color-mix(in srgb, var(--action) 9%, transparent), transparent 70%),
      radial-gradient(700px 260px at 0% 100%, color-mix(in srgb, var(--action) 7%, transparent), transparent 70%),
      var(--ground);
    overflow: hidden;
  }
  .panel[open] {
    display: grid;
    grid-template-rows: auto auto minmax(0, 1fr);
  }
  .panel.inline {
    position: relative;
    inset: auto;
    width: 100%;
    height: min(900px, calc(100dvh - 24px));
    border: 1px solid var(--line);
    border-radius: 18px;
    box-shadow: var(--shadow-lg);
    scroll-margin-top: 12px;
  }

  /* Buttons and fields */
  .btn {
    min-height: 36px;
    padding: 0 16px;
    border: 1px solid var(--line);
    border-radius: 999px;
    background: var(--surface);
    font-weight: 600;
    white-space: nowrap;
    transition: border-color 0.15s, box-shadow 0.15s, filter 0.15s;
  }
  .btn:hover:not(:disabled) { border-color: var(--action); color: var(--action); }
  .btn.primary {
    background: var(--brand);
    border-color: transparent;
    color: var(--brand-ink);
    box-shadow: 0 4px 12px rgb(20 99 255 / 0.28);
  }
  .btn.primary:hover:not(:disabled) { color: var(--brand-ink); border-color: transparent; filter: brightness(1.07); }
  .link {
    min-height: 32px;
    padding: 0;
    border: 0;
    background: none;
    color: var(--action);
    font-weight: 600;
    text-align: left;
  }
  .link:hover { text-decoration: underline; }
  .field {
    min-height: 36px;
    padding: 0 12px;
    border: 1px solid var(--line);
    border-radius: 10px;
    background: var(--surface);
  }
  .field:focus { border-color: var(--action); box-shadow: 0 0 0 3px var(--action-tint); outline: none; }
  .check {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    min-height: 32px;
    cursor: pointer;
  }
  .check input { width: 16px; height: 16px; margin: 0; accent-color: var(--action); }

  /* Top bar */
  .top {
    position: relative;
    z-index: 5;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 12px;
    padding: 10px 16px;
    background: var(--brand);
    color: var(--brand-ink);
  }
  .brand { display: flex; align-items: center; gap: 10px; }
  .brand-mark {
    position: relative;
    display: grid;
    place-items: center;
    width: 34px;
    height: 34px;
    border-radius: 10px;
    background: rgb(255 255 255 / 0.95);
    color: #1463ff;
    box-shadow: 0 2px 6px rgb(8 40 120 / 0.25);
  }
  .brand-mark svg { width: 20px; height: 20px; }
  .brand-mark::after {
    content: "";
    position: absolute;
    top: -3px;
    right: -3px;
    width: 9px;
    height: 9px;
    border-radius: 50%;
    background: var(--spark);
    box-shadow: 0 0 0 2px rgb(255 255 255 / 0.9);
  }
  .top h2 { font-size: 19px; font-weight: 800; letter-spacing: 0.2px; }
  .top .updated { flex: 1; color: rgb(255 255 255 / 0.86); font-size: 13px; }
  .top > .btn {
    background: rgb(255 255 255 / 0.16);
    border-color: rgb(255 255 255 / 0.38);
    color: var(--brand-ink);
  }
  .top > .btn:hover:not(:disabled) { background: rgb(255 255 255 / 0.26); border-color: rgb(255 255 255 / 0.7); color: var(--brand-ink); }
  .top > .btn.solid { background: #ffffff; border-color: #ffffff; color: #0a3fb8; }
  .top > .btn.solid:hover:not(:disabled) { background: #eef5ff; color: #0a3fb8; }
  .top > .field {
    border-color: transparent;
    background: rgb(255 255 255 / 0.95);
    color: #0f2350;
    font-weight: 600;
  }

  .settings {
    position: absolute;
    top: calc(100% + 6px);
    right: 16px;
    width: min(420px, calc(100vw - 32px));
    max-height: calc(100dvh - 90px);
    overflow: auto;
    display: grid;
    gap: 14px;
    padding: 16px;
    background: var(--surface);
    color: var(--ink);
    border: 1px solid var(--line);
    border-radius: 16px;
    box-shadow: var(--shadow-lg);
  }
  .panel.inline .settings { max-height: calc(100% - 70px); }
  .settings[hidden] { display: none; }
  .settings .row { display: grid; gap: 4px; }
  .settings .row > span { font-weight: 600; }
  .settings textarea { min-height: 76px; padding: 8px 12px; resize: vertical; }
  .hint { color: var(--ink-soft); font-size: 13px; }
  .log {
    max-height: 150px;
    overflow: auto;
    display: grid;
    gap: 4px;
    font-size: 12px;
    color: var(--ink-soft);
  }
  .log .error { color: var(--bad); }
  .log .success { color: var(--ok); }
  .log .warning { color: var(--warn); }

  /* Result of the last action */
  .notice {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 8px 16px;
    border-bottom: 1px solid var(--line);
  }
  .notice p { flex: 1; }
  .notice b { margin-right: 6px; }
  .notice.success { background: var(--ok-tint); color: var(--ok); }
  .notice.error { background: var(--bad-tint); color: var(--bad); }
  .notice.warning { background: var(--warn-tint); color: var(--warn); }
  .notice .link { color: inherit; text-decoration: underline; }

  /* Three working areas: subject, week, classes */
  .body {
    min-height: 0;
    display: grid;
    grid-template-columns: 240px minmax(0, 1fr) 384px;
  }
  .subjects, .week, .options { min-height: 0; overflow: auto; overscroll-behavior: contain; scrollbar-width: thin; }
  .subjects {
    padding: 14px 10px;
    border-right: 1px solid var(--line);
    background: color-mix(in srgb, var(--surface) 55%, transparent);
  }
  .week { padding: 14px 16px; }
  .options {
    display: grid;
    grid-template-rows: auto auto auto minmax(0, 1fr);
    overflow: hidden;
    background: var(--surface);
    border-left: 1px solid var(--line);
  }
  .area-title { font-size: 12px; font-weight: 700; color: var(--ink-soft); text-transform: uppercase; letter-spacing: 0.6px; }
  .subjects .area-title { padding: 0 6px 8px; }
  .area-title-row { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 0 8px; padding-right: 6px; }
  .area-title-row .area-title, .area-title-row .link { white-space: nowrap; }
  .area-title-row .link { min-height: 28px; font-size: 12px; }
  .plan-subjects { display: flex; flex-wrap: wrap; gap: 6px 14px; margin: 8px 0; }
  .card.plan { padding: 12px 14px; margin-top: 10px; border: 1px solid var(--line); border-radius: 14px; background: var(--surface); box-shadow: var(--shadow); }
  .plan-title { font-weight: 700; margin: 0 0 6px; color: var(--heading); }
  .card.plan ul { margin: 0; padding-left: 18px; display: grid; gap: 4px; }

  .subject-list { display: grid; gap: 6px; }
  .subject {
    display: grid;
    border: 1px solid transparent;
    border-radius: 14px;
  }
  .subject.on {
    background: var(--surface);
    border-color: color-mix(in srgb, var(--c) 45%, var(--line));
    box-shadow: var(--shadow), inset 4px 0 0 var(--c);
  }
  .subject-main {
    display: grid;
    gap: 2px;
    padding: 9px 12px;
    border: 0;
    border-radius: 14px;
    background: none;
    text-align: left;
  }
  .subject-main:hover { background: var(--surface); }
  .subject-head { display: flex; align-items: center; gap: 8px; }
  .swatch { width: 10px; height: 10px; border-radius: 50%; background: var(--c); flex: none; }
  .subject-code { flex: 1; font-size: 15px; font-weight: 800; }
  .subject-open {
    padding: 1px 8px;
    border-radius: 999px;
    background: var(--action-tint);
    color: var(--action);
    font-size: 11px;
    font-weight: 700;
  }
  .subject-name { font-size: 12px; color: var(--ink-soft); }
  .subject-now { font-size: 13px; }
  .subject-now.none { color: var(--ink-soft); }
  .subject-request { font-size: 12px; color: var(--ink-soft); }
  .size {
    display: inline-block;
    margin-left: 6px;
    padding: 0 8px;
    border-radius: 999px;
    background: var(--action-tint);
    color: var(--action);
    font-size: 11px;
    font-weight: 700;
    vertical-align: middle;
  }
  .subject-request.rejected { color: var(--bad); }
  .subject-request.approved { color: var(--ok); font-weight: 600; }
  .subject .link { padding: 0 12px 4px; }

  /* Week */
  .week-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 12px;
    min-height: 40px;
    margin-bottom: 10px;
  }
  .week-head h3 { font-size: 17px; font-weight: 800; color: var(--heading); }
  .week-head p { flex: 1 1 220px; color: var(--ink-soft); font-size: 13px; }
  .week-head.editing {
    padding: 10px 12px;
    border-radius: 14px;
    background: var(--action-tint);
  }
  .week-head.editing p { color: var(--ink); }
  .week-head .field { width: 130px; }

  table {
    width: 100%;
    table-layout: fixed;
    border-collapse: separate;
    border-spacing: 0;
    border: 1px solid var(--line);
    border-radius: 16px;
    background: var(--surface);
    box-shadow: var(--shadow);
    overflow: hidden;
  }
  th, td { border-bottom: 1px solid var(--line); border-right: 1px solid var(--line); }
  tr > :last-child { border-right: 0; }
  tbody tr:last-child > * { border-bottom: 0; }
  thead th {
    padding: 9px 4px;
    font-size: 14px;
    font-weight: 800;
    color: var(--heading);
    background: var(--action-tint);
  }
  .slot-col { width: 76px; }
  tbody th {
    padding: 8px 4px;
    font-size: 13px;
    font-weight: 700;
    vertical-align: top;
    background: var(--sunken);
  }
  tbody th small { display: block; font-size: 11px; font-weight: 400; color: var(--ink-soft); }
  td { height: 96px; padding: 4px; vertical-align: top; }
  .cell { display: flex; flex-direction: column; gap: 4px; min-height: 88px; }

  .block {
    padding: 5px 7px;
    border-radius: 9px;
    background: color-mix(in srgb, var(--c) 18%, var(--surface));
    box-shadow: inset 3px 0 0 var(--c);
    font-size: 12px;
    overflow: hidden;
  }
  .block b, .block span { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .block b { font-size: 13px; }
  .block.leaving { opacity: 0.5; text-decoration: line-through; }
  .block.incoming {
    background: var(--brand);
    color: var(--brand-ink);
    box-shadow: 0 3px 10px rgb(20 99 255 / 0.3);
  }
  .block.incoming.clash { background: var(--bad-tint); color: var(--bad); box-shadow: inset 0 0 0 2px var(--bad); }

  .count {
    margin-top: auto;
    min-height: 32px;
    border: 1px dashed color-mix(in srgb, var(--action) 45%, var(--line));
    border-radius: 9px;
    background: none;
    color: var(--action);
    font-size: 12px;
    font-weight: 700;
  }
  .count:hover { background: var(--action-tint); border-color: var(--action); }
  .count.on { background: var(--brand); border: 1px solid transparent; color: var(--brand-ink); }

  .pick {
    flex: 1;
    display: grid;
    place-items: center;
    padding: 4px;
    border: 1px dashed var(--line);
    border-radius: 9px;
    background: none;
    color: var(--ink-soft);
    font-size: 12px;
  }
  .pick:hover { border-color: var(--action); background: var(--action-tint); }
  .pick.on {
    border: 0;
    background: var(--brand);
    color: var(--brand-ink);
    font-weight: 700;
  }

  /* Classes */
  .options-head {
    display: flex;
    align-items: baseline;
    gap: 8px;
    padding: 14px 16px 8px;
  }
  .options-head h3 { flex: 1; font-size: 17px; font-weight: 800; color: var(--heading); }
  .options-search { padding: 0 16px 8px; }
  .options-search .field { width: 100%; border-radius: 999px; padding: 0 16px; background: var(--sunken); }
  .filters { display: grid; gap: 8px; padding: 0 16px 10px; border-bottom: 1px solid var(--line); }
  .filter-row { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 12px; font-size: 13px; }
  .chips { display: flex; flex-wrap: wrap; gap: 4px; }
  .chip {
    min-width: 38px;
    min-height: 32px;
    padding: 0 12px;
    border: 1px solid var(--line);
    border-radius: 999px;
    background: none;
    font-size: 13px;
  }
  .chip:hover { border-color: var(--action); color: var(--action); }
  .chip[aria-pressed="true"] {
    border-color: transparent;
    background: var(--brand);
    color: var(--brand-ink);
    font-weight: 700;
  }

  .list { overflow: auto; overscroll-behavior: contain; scrollbar-width: thin; padding: 12px 12px 24px; display: grid; gap: 10px; align-content: start; background: var(--sunken); }
  .option {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: start;
    border: 1px solid var(--line);
    border-radius: 14px;
    background: var(--surface);
    box-shadow: var(--shadow);
    transition: border-color 0.15s, box-shadow 0.15s;
  }
  .option:hover { border-color: color-mix(in srgb, var(--action) 55%, var(--line)); }
  .option.on { border-color: var(--action); box-shadow: 0 0 0 2px var(--action-tint), var(--shadow); }
  .option.full { background: var(--sunken); box-shadow: none; }
  .option-main {
    display: grid;
    gap: 2px;
    padding: 10px 6px 10px 14px;
    border: 0;
    border-radius: 14px;
    background: none;
    text-align: left;
  }
  .option-name { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 8px; font-size: 15px; font-weight: 800; }
  .option-name small { font-size: 12px; font-weight: 600; color: var(--ink-soft); }
  .option-note { font-size: 12px; color: var(--ink-soft); }
  .option-note.bad { color: var(--bad); font-weight: 600; }
  .option-note.good { color: var(--ok); font-weight: 600; }
  .option-note.warn { color: var(--warn); font-weight: 600; }
  .option-dates { font-size: 12px; color: var(--ink-soft); }
  .option-lecturer { font-size: 12px; color: var(--ink-soft); overflow-wrap: anywhere; }
  .option > .btn { margin: 10px 12px 10px 4px; }
  .option-more {
    grid-column: 1 / -1;
    display: grid;
    gap: 8px;
    margin: 0 14px;
    padding: 8px 0 12px;
    border-top: 1px solid var(--line);
    font-size: 13px;
  }
  .option-more ul { margin: 0; padding: 0; list-style: none; display: grid; gap: 2px; }
  .option-more .actions { display: flex; gap: 8px; margin-top: 2px; }
  .confirm-title { font-size: 14px; font-weight: 800; color: var(--heading); }

  .empty { padding: 24px 12px; display: grid; gap: 10px; justify-items: center; text-align: center; color: var(--ink-soft); }

  /* Narrower panel (small window, or embedded in a narrow FAP column): subjects become a strip on top.
     Container queries, so the embedded panel follows its own width, not the window's. */
  @container panel (max-width: 1120px) {
    .body {
      grid-template-columns: minmax(0, 1fr) 340px;
      grid-template-rows: auto minmax(0, 1fr);
    }
    .subjects { grid-column: 1 / -1; padding: 10px 12px; border-right: 0; border-bottom: 1px solid var(--line); }
    .subjects .area-title { display: none; }
    .subject-list { grid-auto-flow: column; grid-auto-columns: 210px; justify-content: start; }
    .subject-name { display: none; }
    .week { padding: 12px; }
    .slot-col { width: 60px; }
  }
  @container panel (max-width: 820px) {
    .body { display: block; overflow: auto; }
    .week, .options, .list { overflow: visible; }
    .options { display: block; border-left: 0; border-top: 1px solid var(--line); }
    .week { padding: 10px 8px; }
    .slot-col { width: 50px; }
    tbody th { padding: 6px 2px; font-size: 12px; }
    tbody th small { font-size: 10px; }
    td { height: 72px; padding: 2px; }
    .cell { min-height: 68px; }
    .block { padding: 4px 5px; font-size: 11px; }
    .block b { font-size: 11px; }
    .count { font-size: 11px; padding: 0; }
    .top .updated { flex-basis: 100%; order: 9; }
  }
`;
