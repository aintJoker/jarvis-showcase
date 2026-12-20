// The controls the settings panel is built from, shared by the widgets that add settings.
import { el } from "./dom.js";

export const hint = text => el("p", "set-hint", text);
export const sub = text => el("div", "set-sub", text);
export const stateText = (text, off) => el("span", "set-state" + (off ? " off" : ""), text);

export function row(label, ...controls) {
  const box = el("div", "set-row"), right = el("span", "set-right");
  right.append(...controls);
  box.append(el("span", null, label), right);
  return box;
}

export function miniButton(label, onClick, danger) {
  const b = el("button", "set-mini" + (danger ? " danger" : ""), label);
  b.type = "button";
  b.onclick = onClick;
  return b;
}

export function toggle(on, onFlip, disabled) {
  const b = el("button", "set-switch" + (on ? " on" : ""), on ? "ON" : "OFF");
  b.type = "button";
  b.disabled = !!disabled;
  b.onclick = () => onFlip(!on);
  return b;
}

export function seg(options, current, onPick) {
  const box = el("div", "set-seg");
  for (const [value, label] of options) {
    const b = el("button", value === current ? "on" : null, label);
    b.type = "button";
    b.onclick = () => { if (value !== current) onPick(value); };
    box.append(b);
  }
  return box;
}

// A one-line form. onSubmit gets the trimmed text and clears nothing itself: the caller redraws.
export function lineForm({ placeholder, label, type = "text", onSubmit }) {
  const form = el("form", "set-form"), input = el("input"), go = el("button", "set-mini", label);
  input.type = type;
  input.placeholder = placeholder;
  input.autocomplete = "off";
  input.spellcheck = false;
  form.append(input, go);
  form.onsubmit = e => {
    e.preventDefault();
    const text = input.value.trim();
    if (text) onSubmit(text, input);
  };
  return form;
}
