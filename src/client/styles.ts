// Reversible scoped stylesheet managed via ctx.effect(). Zero residual DOM/styles on unload.
import type { Dispose } from './dsh.ts'

const STYLE_ATTR = 'data-draftahead-style'

const DRAFTAHEAD_CSS = `
/* Hide native DSH placeholder strictly inside the composer card that currently displays an active DraftAhead empty-box ghost.
   Never mutates host DOM and never paints an opaque backdrop over the blinking caret. */
[data-composer-card]:has([data-draftahead-empty-ghost="true"]) [data-composer-placeholder] {
  opacity: 0 !important;
  visibility: hidden !important;
}

.draftahead-overlay-root {
  position: relative;
  width: 100%;
  height: 0;
  pointer-events: none;
  user-select: none;
  -webkit-user-select: none;
}

.draftahead-ghost-clip {
  position: absolute;
  overflow: hidden;
  pointer-events: none;
  user-select: none;
  -webkit-user-select: none;
  contain: layout style;
  z-index: 2;
}

.draftahead-ghost-text {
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

body[data-ds-dark-theme] .draftahead-ghost-text {
  color: var(--dsw-alias-label-tertiary, rgba(255, 255, 255, 0.42));
}

.draftahead-multi-badge {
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

body[data-ds-dark-theme] .draftahead-multi-badge {
  background: var(--dsw-specific-input-major, rgba(31, 35, 41, 0.94));
  border-color: var(--dsw-alias-border-l2, rgba(255, 255, 255, 0.16));
  color: var(--dsw-alias-label-secondary, rgba(255, 255, 255, 0.72));
}

.draftahead-status-bar {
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

body[data-ds-dark-theme] .draftahead-status-bar {
  background: var(--dsw-specific-input-major, #1f2329);
  color: var(--dsw-alias-label-secondary, rgba(255, 255, 255, 0.78));
}

.draftahead-status-dismiss {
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

.draftahead-status-dismiss:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(128, 128, 128, 0.12));
}

/* Settings Section */
.draftahead-settings {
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

.draftahead-settings *,
.draftahead-settings *::before,
.draftahead-settings *::after {
  box-sizing: border-box;
}

.draftahead-settings-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.draftahead-settings-title {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
  line-height: 24px;
  color: var(--dsw-alias-label-primary, inherit);
}

.draftahead-settings-subtitle {
  margin: 4px 0 0;
  font-size: 13px;
  color: var(--dsw-alias-label-secondary, #666);
}

.draftahead-card {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 14px 16px;
  border-radius: var(--dsw-radius-lg, 12px);
  border: 1px solid var(--dsw-alias-border-l1, rgba(128, 128, 128, 0.2));
  background: var(--dsw-specific-input-major, rgba(128, 128, 128, 0.04));
  min-width: 0;
}

.draftahead-card-notice {
  border-color: var(--dsw-alias-border-l2, rgba(77, 107, 254, 0.35));
}

.draftahead-card-warn {
  border-color: rgba(217, 119, 6, 0.45);
}

.draftahead-card-title {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  line-height: 20px;
  color: var(--dsw-alias-label-primary, inherit);
}

.draftahead-card-desc {
  margin: 0;
  font-size: 12.5px;
  line-height: 19px;
  color: var(--dsw-alias-label-secondary, #666);
  overflow-wrap: anywhere;
}

.draftahead-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  min-width: 0;
}

.draftahead-row-wrap {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.draftahead-row-meta {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
  flex: 1 1 auto;
}

.draftahead-row-label {
  font-size: 13px;
  font-weight: 500;
  color: var(--dsw-alias-label-primary, inherit);
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.draftahead-row-desc {
  font-size: 12px;
  line-height: 17px;
  color: var(--dsw-alias-label-secondary, #666);
  overflow-wrap: anywhere;
}

.draftahead-inline-note {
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

body[data-ds-dark-theme] .draftahead-inline-note {
  color: #fbbf24;
  background: rgba(251, 191, 36, 0.08);
}

.draftahead-inline-info {
  font-size: 12px;
  line-height: 17px;
  color: var(--dsw-alias-label-secondary, #555);
  padding: 8px 10px;
  border-radius: var(--dsw-radius-sm, 6px);
  border: 1px solid var(--dsw-alias-border-l1, rgba(128, 128, 128, 0.25));
  background: rgba(128, 128, 128, 0.05);
}

.draftahead-badge {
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

.draftahead-badge-ok {
  border-color: rgba(22, 163, 74, 0.4);
  color: #15803d;
}

body[data-ds-dark-theme] .draftahead-badge-ok {
  color: #4ade80;
}

.draftahead-badge-warn {
  border-color: rgba(217, 119, 6, 0.45);
  color: #b45309;
}

body[data-ds-dark-theme] .draftahead-badge-warn {
  color: #fbbf24;
}

.draftahead-badge-danger {
  border-color: rgba(220, 38, 38, 0.45);
  color: #dc2626;
}

body[data-ds-dark-theme] .draftahead-badge-danger {
  color: #f87171;
}

.draftahead-btn {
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

.draftahead-btn:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover, rgba(128, 128, 128, 0.12));
}

.draftahead-btn:disabled {
  opacity: 0.48;
  cursor: not-allowed;
}

.draftahead-btn-sm {
  padding: 3px 9px;
  font-size: 12px;
  line-height: 16px;
}

.draftahead-btn-primary {
  border-color: transparent;
  background: var(--dsw-alias-button-info-fill, #4d6bfe);
  color: var(--dsw-alias-label-on-color, #fff);
}

.draftahead-btn-primary:hover:not(:disabled) {
  background: var(--dsw-alias-button-info-hover, #3b58e8);
}

.draftahead-btn-danger {
  border-color: rgba(220, 38, 38, 0.45);
  color: #dc2626;
}

body[data-ds-dark-theme] .draftahead-btn-danger {
  color: #f87171;
}

.draftahead-btn-danger:hover:not(:disabled) {
  background: rgba(220, 38, 38, 0.1);
}

.draftahead-btn-active {
  border-color: var(--dsw-alias-button-info-fill, #4d6bfe);
  background: rgba(77, 107, 254, 0.12);
  color: var(--dsw-alias-label-primary, inherit);
}

.draftahead-select,
.draftahead-input {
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

.draftahead-input:disabled,
.draftahead-select:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.draftahead-input-sm {
  width: 110px;
  min-width: 84px;
}

.draftahead-input-grow {
  flex: 1 1 220px;
  min-width: 160px;
}

.draftahead-segmented {
  display: inline-flex;
  flex-wrap: wrap;
  gap: 6px;
}

.draftahead-perf-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(145px, 1fr));
  gap: 8px;
}

.draftahead-perf-card {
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

.draftahead-perf-card:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover, rgba(128, 128, 128, 0.08));
}

.draftahead-perf-card:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.draftahead-perf-card-active {
  border-color: var(--dsw-alias-button-info-fill, #4d6bfe);
  background: rgba(77, 107, 254, 0.1);
}

.draftahead-perf-title {
  font-size: 12.5px;
  font-weight: 600;
}

.draftahead-perf-hint {
  font-size: 11px;
  line-height: 15px;
  color: var(--dsw-alias-label-secondary, #666);
}

.draftahead-details {
  border-top: 1px solid var(--dsw-alias-border-l1, rgba(128, 128, 128, 0.16));
  padding-top: 10px;
}

.draftahead-details-compact {
  border-top: none;
  padding-top: 4px;
}

.draftahead-details-summary {
  cursor: pointer;
  font-size: 12.5px;
  font-weight: 500;
  color: var(--dsw-alias-label-secondary, #666);
  user-select: none;
}

.draftahead-details-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-top: 10px;
}

.draftahead-grid-2 {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
  gap: 10px;
}

.draftahead-grid-3 {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
  gap: 8px;
}

.draftahead-stat-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
  gap: 8px;
}

.draftahead-stat-box {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 9px 11px;
  border-radius: var(--dsw-radius-md, 8px);
  border: 1px solid var(--dsw-alias-border-l1, rgba(128, 128, 128, 0.2));
  background: rgba(128, 128, 128, 0.04);
  min-width: 0;
}

.draftahead-stat-label {
  font-size: 11.5px;
  line-height: 16px;
  color: var(--dsw-alias-label-secondary, #666);
}

.draftahead-stat-value {
  font-size: 14px;
  font-weight: 600;
  line-height: 20px;
  color: var(--dsw-alias-label-primary, inherit);
  overflow-wrap: anywhere;
}

.draftahead-stat-sub {
  font-size: 11px;
  line-height: 15px;
  color: var(--dsw-alias-label-secondary, #666);
}

.draftahead-memory-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.draftahead-memory-item {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px 12px;
  border-radius: var(--dsw-radius-md, 8px);
  border: 1px solid var(--dsw-alias-border-l1, rgba(128, 128, 128, 0.2));
  background: rgba(128, 128, 128, 0.03);
}

.draftahead-memory-rule {
  margin: 0;
  font-size: 13px;
  line-height: 19px;
  color: var(--dsw-alias-label-primary, inherit);
  overflow-wrap: anywhere;
}

.draftahead-memory-rule-disabled {
  opacity: 0.6;
}

.draftahead-confirm-box {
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

.draftahead-history-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.draftahead-history-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 6px 8px;
  border-radius: var(--dsw-radius-sm, 6px);
  border: 1px solid var(--dsw-alias-border-l1, rgba(128, 128, 128, 0.16));
  cursor: pointer;
}

.draftahead-mono {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 12px;
}

.draftahead-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.draftahead-field-label {
  font-size: 12px;
  color: var(--dsw-alias-label-secondary, #666);
}

.draftahead-shortcut-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.draftahead-shortcut-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 6px 0;
  border-bottom: 1px solid var(--dsw-alias-border-l1, rgba(128, 128, 128, 0.12));
}

.draftahead-shortcut-row:last-child {
  border-bottom: none;
}

.draftahead-keycap {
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

.draftahead-keycap-unbound {
  opacity: 0.6;
  font-family: inherit;
}

.draftahead-feedback {
  padding: 8px 12px;
  border-radius: var(--dsw-radius-md, 8px);
  font-size: 12.5px;
  border: 1px solid var(--dsw-alias-border-l1, rgba(128, 128, 128, 0.25));
  color: var(--dsw-alias-label-primary, inherit);
}

.draftahead-feedback-error {
  border-color: rgba(220, 38, 38, 0.45);
  color: #dc2626;
}

body[data-ds-dark-theme] .draftahead-feedback-error {
  color: #f87171;
}

.draftahead-pill-list {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.draftahead-pill {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 4px 10px;
  border-radius: var(--dsw-radius-md, 8px);
  border: 1px solid var(--dsw-alias-border-l1, rgba(128, 128, 128, 0.25));
  font-size: 12.5px;
}

.draftahead-switch {
  flex: none;
  width: 16px;
  height: 16px;
  accent-color: var(--dsw-alias-button-info-fill, #4d6bfe);
  cursor: pointer;
}

.draftahead-switch:disabled {
  cursor: not-allowed;
}

.draftahead-divider {
  height: 1px;
  background: var(--dsw-alias-border-l1, rgba(128, 128, 128, 0.16));
  margin: 2px 0;
}
`

export function installDraftAheadStyles(): Dispose {
  if (typeof document === 'undefined' || !document.head) return () => {}
  const style = document.createElement('style')
  style.setAttribute(STYLE_ATTR, '1')
  style.textContent = DRAFTAHEAD_CSS
  document.head.appendChild(style)
  return () => {
    style.remove()
  }
}
