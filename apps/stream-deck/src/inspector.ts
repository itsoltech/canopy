import { objectOf, parseObject, str } from "@canopy/domain/json";
import { choice, groups, keys, uuid } from "./catalog.ts";

function connect(port: string, context: string, event: string, _info: string, actionInfo: string) {
  const info = parseObject(actionInfo);
  const action = str(info["action"]);
  const group = groups.find((item) => `${uuid}.${item.id}` === action);
  const host = document.querySelector('[role="radiogroup"]');
  const help = document.querySelector('[role="status"]');

  if (!host || !help || !group || !context) return;
  const settings = objectOf(objectOf(info["payload"])["settings"]);
  const socket = new WebSocket(`ws://127.0.0.1:${port}`);
  const buttons: HTMLButtonElement[] = [];

  function select(value: string) {
    for (const button of buttons) {
      button.setAttribute("aria-checked", String(button.value === value));
      button.tabIndex = button.value === value ? 0 : -1;
    }
  }

  help.textContent = group.tooltip;
  host.replaceChildren();

  if (group.choices.length > 1) {
    for (const key of group.choices) {
      const button = document.createElement("button");
      button.type = "button";
      button.setAttribute("role", "radio");
      button.value = key;
      button.textContent = keys[key].choice;
      button.disabled = true;
      button.onclick = () => {
        if (socket.readyState !== WebSocket.OPEN) return;
        select(key);
        socket.send(JSON.stringify({ event: "setSettings", action, context, payload: { choice: key } }));
      };

      button.onkeydown = (press) => {
        const delta = ["ArrowDown", "ArrowRight"].includes(press.key)
          ? 1
          : ["ArrowUp", "ArrowLeft"].includes(press.key)
            ? -1
            : 0;

        if (!delta) return;
        press.preventDefault();
        const next = buttons[(buttons.indexOf(button) + buttons.length + delta) % buttons.length];
        next?.focus();
        next?.click();
      };

      buttons.push(button);
      host.append(button);
    }

    select(choice(action, str(settings["choice"])) ?? group.choices[0]);
  }

  socket.onopen = () => {
    socket.send(JSON.stringify({ event, uuid: context }));

    for (const button of buttons) button.disabled = false;
  };

  socket.onclose = () => {
    for (const button of buttons) button.disabled = true;
    help.textContent = "Stream Deck disconnected. Select the key again.";
  };
}

Object.assign(window, { connectElgatoStreamDeckSocket: connect });
