// Reversible scoped stylesheet managed via ctx.effect(). Zero residual DOM/styles on unload.
import type { Dispose } from './dsh.ts'

const STYLE_ATTR = 'data-nextcue-style'

const NEXTCUE_CSS = `
/* Hide native DSH placeholder strictly inside the composer card that currently displays an active NextCue empty-box ghost.
   Never mutates host DOM and never paints an opaque backdrop over the blinking caret. */
[data-composer-card]:has([data-nextcue-empty-ghost="true"]) [data-composer-placeholder] {
  opacity: 0 !important;
  visibility: hidden !important;
}

.nextcue-overlay-root {
  position: relative;
  width: 100%;
  height: 0;
  pointer-events: none;
  user-select: none;
  -webkit-user-select: none;
}

.nextcue-ghost-clip {
  position: absolute;
  overflow: hidden;
  pointer-events: none;
  user-select: none;
  -webkit-user-select: none;
  contain: layout style;
  z-index: 2;
}

.nextcue-ghost-text {
  position: absolute;
  margin: 0;
  padding: 0;
  color: var(--dsw-alias-label-tertiary, rgba(128, 128, 128, 0.55));
  white-space: pre-wrap;
  overflow-wrap: break-word;
  word-break: break-word;
  pointer-events: none;
  user-select: none;
  -webkit-user-select: none;
}

body[data-ds-dark-theme] .nextcue-ghost-text {
  color: var(--dsw-alias-label-tertiary, rgba(255, 255, 255, 0.42));
}

.nextcue-multi-badge {
  position: absolute;
  right: 10px;
  bottom: 6px;
  z-index: 3;
  padding: 2px 8px;
  border-radius: var(--dsw-radius-sm, 6px);
  border: 1px solid var(--dsw-alias-border-l1, rgba(128, 128, 128, 0.2));
  background: var(--dsw-specific-input-major, rgba(255, 255, 255, 0.94));
  color: var(--dsw-alias-label-secondary, #666);
  box-shadow: var(--dsw-elevation-soft, 0 1px 4px rgba(0, 0, 0, 0.06));
  font-family: var(--dsw-font-family, inherit);
  font-size: 11px;
  line-height: 16px;
  white-space: nowrap;
  pointer-events: none;
  user-select: none;
  -webkit-user-select: none;
}

body[data-ds-dark-theme] .nextcue-multi-badge {
  background: var(--dsw-specific-input-major, rgba(31, 35, 41, 0.94));
  border-color: var(--dsw-alias-border-l2, rgba(255, 255, 255, 0.16));
  color: var(--dsw-alias-label-secondary, rgba(255, 255, 255, 0.72));
}

.nextcue-status-bar {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 8px;
  z-index: 12;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 6px 10px;
  border-radius: var(--dsw-radius-md, 10px);
  border: 1px solid var(--dsw-alias-border-l2, rgba(128, 128, 128, 0.25));
  background: var(--dsw-specific-input-major, #fff);
  color: var(--dsw-alias-label-secondary, #555);
  box-shadow: var(--dsw-elevation-soft, 0 2px 8px rgba(0, 0, 0, 0.08));
  font-family: var(--dsw-font-family, inherit);
  font-size: 12px;
  line-height: 18px;
  pointer-events: auto;
}

body[data-ds-dark-theme] .nextcue-status-bar {
  background: var(--dsw-specific-input-major, #1f2329);
  color: var(--dsw-alias-label-secondary, rgba(255, 255, 255, 0.78));
}

.nextcue-status-dismiss {
  flex: none;
  border: 1px solid var(--dsw-alias-border-l2, rgba(128, 128, 128, 0.3));
  border-radius: var(--dsw-radius-sm, 6px);
  background: transparent;
  color: var(--dsw-alias-label-primary, inherit);
  padding: 2px 8px;
  font-size: 12px;
  line-height: 16px;
  white-space: nowrap;
  cursor: pointer;
}

.nextcue-status-dismiss:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(128, 128, 128, 0.12));
}

/* Settings Section */
.nextcue-settings {
  display: flex;
  flex-direction: column;
  gap: 16px;
  padding: 4px 2px 32px;
  color: var(--dsw-alias-label-primary, inherit);
  font-family: var(--dsw-font-family, inherit);
  font-size: 13px;
  line-height: 20px;
  min-width: 0;
  box-sizing: border-box;
}

.nextcue-settings *,
.nextcue-settings *::before,
.nextcue-settings *::after {
  box-sizing: border-box;
}

.nextcue-settings-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.nextcue-settings-title {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
  line-height: 24px;
  color: var(--dsw-alias-label-primary, inherit);
}

.nextcue-settings-subtitle {
  margin: 4px 0 0;
  font-size: 13px;
  color: var(--dsw-alias-label-secondary, #666);
}

.nextcue-card {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 14px 16px;
  border-radius: var(--dsw-radius-lg, 12px);
  border: 1px solid var(--dsw-alias-border-l1, rgba(128, 128, 128, 0.2));
  background: var(--dsw-specific-input-major, rgba(128, 128, 128, 0.04));
  min-width: 0;
}

.nextcue-card-notice {
  border-color: var(--dsw-alias-border-l2, rgba(77, 107, 254, 0.35));
}

.nextcue-card-warn {
  border-color: rgba(217, 119, 6, 0.45);
}

.nextcue-card-title {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  line-height: 20px;
  color: var(--dsw-alias-label-primary, inherit);
}

.nextcue-card-desc {
  margin: 0;
  font-size: 12.5px;
  line-height: 19px;
  color: var(--dsw-alias-label-secondary, #666);
  overflow-wrap: anywhere;
}

.nextcue-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  min-width: 0;
}

.nextcue-row-wrap {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.nextcue-row-meta {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
  flex: 1 1 auto;
}

.nextcue-row-label {
  font-size: 13px;
  font-weight: 500;
  color: var(--dsw-alias-label-primary, inherit);
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.nextcue-row-desc {
  font-size: 12px;
  line-height: 17px;
  color: var(--dsw-alias-label-secondary, #666);
  overflow-wrap: anywhere;
}

.nextcue-inline-note {
  font-size: 12px;
  line-height: 17px;
  color: #b45309;
  padding: 7px 10px;
  border-radius: var(--dsw-radius-sm, 6px);
  border: 1px solid rgba(217, 119, 6, 0.35);
  background: rgba(217, 119, 6, 0.06);
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

body[data-ds-dark-theme] .nextcue-inline-note {
  color: #fbbf24;
  background: rgba(251, 191, 36, 0.08);
}

.nextcue-inline-info {
  font-size: 12px;
  line-height: 17px;
  color: var(--dsw-alias-label-secondary, #555);
  padding: 8px 10px;
  border-radius: var(--dsw-radius-sm, 6px);
  border: 1px solid var(--dsw-alias-border-l1, rgba(128, 128, 128, 0.25));
  background: rgba(128, 128, 128, 0.05);
}

.nextcue-badge {
  display: inline-flex;
  align-items: center;
  padding: 1px 7px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 500;
  line-height: 16px;
  white-space: nowrap;
  border: 1px solid var(--dsw-alias-border-l2, rgba(128, 128, 128, 0.3));
  color: var(--dsw-alias-label-secondary, #555);
}

.nextcue-badge-ok {
  border-color: rgba(22, 163, 74, 0.4);
  color: #15803d;
}

body[data-ds-dark-theme] .nextcue-badge-ok {
  color: #4ade80;
}

.nextcue-badge-warn {
  border-color: rgba(217, 119, 6, 0.45);
  color: #b45309;
}

body[data-ds-dark-theme] .nextcue-badge-warn {
  color: #fbbf24;
}

.nextcue-badge-danger {
  border-color: rgba(220, 38, 38, 0.45);
  color: #dc2626;
}

body[data-ds-dark-theme] .nextcue-badge-danger {
  color: #f87171;
}

.nextcue-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  gap: 6px;
  padding: 6px 12px;
  border-radius: var(--dsw-radius-md, 8px);
  border: 1px solid var(--dsw-alias-border-l2, rgba(128, 128, 128, 0.3));
  background: transparent;
  color: var(--dsw-alias-label-primary, inherit);
  font-family: inherit;
  font-size: 12.5px;
  font-weight: 500;
  line-height: 18px;
  white-space: nowrap;
  cursor: pointer;
}

.nextcue-btn:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover, rgba(128, 128, 128, 0.12));
}

.nextcue-btn:disabled {
  opacity: 0.48;
  cursor: not-allowed;
}

.nextcue-btn-sm {
  padding: 3px 9px;
  font-size: 12px;
  line-height: 16px;
}

.nextcue-btn-primary {
  border-color: transparent;
  background: var(--dsw-alias-button-info-fill, #4d6bfe);
  color: var(--dsw-alias-label-on-color, #fff);
}

.nextcue-btn-primary:hover:not(:disabled) {
  background: var(--dsw-alias-button-info-hover, #3b58e8);
}

.nextcue-btn-danger {
  border-color: rgba(220, 38, 38, 0.45);
  color: #dc2626;
}

body[data-ds-dark-theme] .nextcue-btn-danger {
  color: #f87171;
}

.nextcue-btn-danger:hover:not(:disabled) {
  background: rgba(220, 38, 38, 0.1);
}

.nextcue-btn-active {
  border-color: var(--dsw-alias-button-info-fill, #4d6bfe);
  background: rgba(77, 107, 254, 0.12);
  color: var(--dsw-alias-label-primary, inherit);
}

.nextcue-select,
.nextcue-input {
  min-width: 100px;
  max-width: 100%;
  padding: 5px 10px;
  border-radius: var(--dsw-radius-sm, 6px);
  border: 1px solid var(--dsw-alias-border-l2, rgba(128, 128, 128, 0.35));
  background: var(--dsw-specific-input-major, transparent);
  color: var(--dsw-alias-label-primary, inherit);
  font-family: inherit;
  font-size: 12.5px;
  line-height: 18px;
}

.nextcue-input:disabled,
.nextcue-select:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.nextcue-input-sm {
  width: 110px;
  min-width: 84px;
}

.nextcue-input-grow {
  flex: 1 1 220px;
  min-width: 160px;
}

.nextcue-segmented {
  display: inline-flex;
  flex-wrap: wrap;
  gap: 6px;
}

.nextcue-perf-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(145px, 1fr));
  gap: 8px;
}

.nextcue-perf-card {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 3px;
  padding: 8px 10px;
  border-radius: var(--dsw-radius-md, 8px);
  border: 1px solid var(--dsw-alias-border-l2, rgba(128, 128, 128, 0.25));
  background: transparent;
  color: var(--dsw-alias-label-primary, inherit);
  font-family: inherit;
  text-align: left;
  cursor: pointer;
  min-width: 0;
}

.nextcue-perf-card:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover, rgba(128, 128, 128, 0.08));
}

.nextcue-perf-card:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.nextcue-perf-card-active {
  border-color: var(--dsw-alias-button-info-fill, #4d6bfe);
  background: rgba(77, 107, 254, 0.1);
}

.nextcue-perf-title {
  font-size: 12.5px;
  font-weight: 600;
}

.nextcue-perf-hint {
  font-size: 11px;
  line-height: 15px;
  color: var(--dsw-alias-label-secondary, #666);
}

.nextcue-details {
  border-top: 1px solid var(--dsw-alias-border-l1, rgba(128, 128, 128, 0.16));
  padding-top: 10px;
}

.nextcue-details-compact {
  border-top: none;
  padding-top: 4px;
}

.nextcue-details-summary {
  cursor: pointer;
  font-size: 12.5px;
  font-weight: 500;
  color: var(--dsw-alias-label-secondary, #666);
  user-select: none;
}

.nextcue-details-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-top: 10px;
}

.nextcue-grid-2 {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
  gap: 10px;
}

.nextcue-grid-3 {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
  gap: 8px;
}

.nextcue-stat-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
  gap: 8px;
}

.nextcue-stat-box {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 9px 11px;
  border-radius: var(--dsw-radius-md, 8px);
  border: 1px solid var(--dsw-alias-border-l1, rgba(128, 128, 128, 0.2));
  background: rgba(128, 128, 128, 0.04);
  min-width: 0;
}

.nextcue-stat-label {
  font-size: 11.5px;
  line-height: 16px;
  color: var(--dsw-alias-label-secondary, #666);
}

.nextcue-stat-value {
  font-size: 14px;
  font-weight: 600;
  line-height: 20px;
  color: var(--dsw-alias-label-primary, inherit);
  overflow-wrap: anywhere;
}

.nextcue-stat-sub {
  font-size: 11px;
  line-height: 15px;
  color: var(--dsw-alias-label-secondary, #666);
}

.nextcue-memory-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.nextcue-memory-item {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px 12px;
  border-radius: var(--dsw-radius-md, 8px);
  border: 1px solid var(--dsw-alias-border-l1, rgba(128, 128, 128, 0.2));
  background: rgba(128, 128, 128, 0.03);
}

.nextcue-memory-rule {
  margin: 0;
  font-size: 13px;
  line-height: 19px;
  color: var(--dsw-alias-label-primary, inherit);
  overflow-wrap: anywhere;
}

.nextcue-memory-rule-disabled {
  opacity: 0.6;
}

.nextcue-confirm-box {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 10px;
  border-radius: var(--dsw-radius-sm, 6px);
  border: 1px solid rgba(220, 38, 38, 0.4);
  background: rgba(220, 38, 38, 0.05);
  font-size: 12px;
}

.nextcue-history-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.nextcue-history-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 6px 8px;
  border-radius: var(--dsw-radius-sm, 6px);
  border: 1px solid var(--dsw-alias-border-l1, rgba(128, 128, 128, 0.16));
  cursor: pointer;
}

.nextcue-mono {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 12px;
}

.nextcue-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.nextcue-field-label {
  font-size: 12px;
  color: var(--dsw-alias-label-secondary, #666);
}

.nextcue-shortcut-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.nextcue-shortcut-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 6px 0;
  border-bottom: 1px solid var(--dsw-alias-border-l1, rgba(128, 128, 128, 0.12));
}

.nextcue-shortcut-row:last-child {
  border-bottom: none;
}

.nextcue-keycap {
  display: inline-flex;
  align-items: center;
  padding: 3px 9px;
  border-radius: var(--dsw-radius-sm, 6px);
  border: 1px solid var(--dsw-alias-border-l2, rgba(128, 128, 128, 0.35));
  background: rgba(128, 128, 128, 0.08);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 12px;
  line-height: 16px;
  white-space: nowrap;
}

.nextcue-keycap-unbound {
  opacity: 0.6;
  font-family: inherit;
}

.nextcue-feedback {
  padding: 8px 12px;
  border-radius: var(--dsw-radius-md, 8px);
  font-size: 12.5px;
  border: 1px solid var(--dsw-alias-border-l1, rgba(128, 128, 128, 0.25));
  color: var(--dsw-alias-label-primary, inherit);
}

.nextcue-feedback-error {
  border-color: rgba(220, 38, 38, 0.45);
  color: #dc2626;
}

body[data-ds-dark-theme] .nextcue-feedback-error {
  color: #f87171;
}

.nextcue-pill-list {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.nextcue-pill {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 4px 10px;
  border-radius: var(--dsw-radius-md, 8px);
  border: 1px solid var(--dsw-alias-border-l1, rgba(128, 128, 128, 0.25));
  font-size: 12.5px;
}

.nextcue-switch {
  flex: none;
  width: 16px;
  height: 16px;
  accent-color: var(--dsw-alias-button-info-fill, #4d6bfe);
  cursor: pointer;
}

.nextcue-switch:disabled {
  cursor: not-allowed;
}

.nextcue-divider {
  height: 1px;
  background: var(--dsw-alias-border-l1, rgba(128, 128, 128, 0.16));
  margin: 2px 0;
}
`

export function installNextCueStyles(): Dispose {
  if (typeof document === 'undefined' || !document.head) return () => {}
  const style = document.createElement('style')
  style.setAttribute(STYLE_ATTR, '1')
  style.textContent = NEXTCUE_CSS
  document.head.appendChild(style)
  return () => {
    style.remove()
  }
}
