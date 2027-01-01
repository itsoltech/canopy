import { mount } from "svelte";
import { num, parseObject, str } from "@canopy/domain/json";
import { isThemeName, themeVariables } from "@canopy/ui/themes";
import { devicePreferences } from "#lib/features/settings/device-preferences.svelte.ts";
import Preview from "./Preview.svelte";
import "./preview.css";

const data = parseObject(document.getElementById("appearance")?.textContent ?? "");
const root = document.documentElement;
const mode = data["dark"] === true ? "dark" : "light";
const theme = str(data["theme"]);

root.classList.toggle("dark", mode === "dark");

root.style.colorScheme = mode;

root.style.fontSize = `${16 * (num(data["scale"]) || 1)}px`;

for (const [key, value] of Object.entries(themeVariables(isThemeName(theme) ? theme : "birch", mode)))
  root.style.setProperty(`--theme-${key}`, value);

if (data["reduced"] === true) devicePreferences.values.reduceMotion = "always";

mount(Preview, { target: document.body });
