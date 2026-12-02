import type { ui } from "@canopy/contracts";
import wordmarkDark from "../../../../../../design/brand/canopy-wordmark.svg?url";
import wordmarkLight from "../../../../../../design/brand/canopy-wordmark-inverse.svg?url";
import {
  activityDate,
  activityDuration,
  activityMonth,
  activityNumber,
  metrics,
  type ActivityCalendar,
  type Metric,
} from "./calendar.ts";
import {
  activityCardBackgroundTint,
  useLightWordmark,
  type ActivityCardLayout,
  type ActivityCardPalette,
} from "./share-card-options.ts";

export interface ActivityCardData {
  report: ui.GetOwnerActivityResponse;
  calendar: ActivityCalendar;
  metric: Metric;
  layout: ActivityCardLayout;
  palette: ActivityCardPalette;
}

function drawBackground(ctx: CanvasRenderingContext2D, { layout, palette }: ActivityCardData, tint: string) {
  ctx.save();
  ctx.scale(layout.width, layout.height);
  const gradient = ctx.createRadialGradient(0.97, 0.02, 0, 0.97, 0.02, 0.72);
  gradient.addColorStop(0, tint);
  gradient.addColorStop(1, palette.background);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 1, 1);
  ctx.restore();
}

function drawHeader(
  ctx: CanvasRenderingContext2D,
  { layout, palette }: ActivityCardData,
  logo: HTMLImageElement,
  dates: string,
) {
  const { margin, header, width } = layout;
  const logoHeight = (header.logoSize * logo.naturalHeight) / logo.naturalWidth;
  const logoTop = header.baseline - header.size * 0.6 - logoHeight / 2;
  ctx.drawImage(logo, width - margin - header.logoSize, logoTop, header.logoSize, logoHeight);
  ctx.fillStyle = palette.ink;
  ctx.font = `700 ${header.size}px system-ui, sans-serif`;
  ctx.fillText("My activity", margin, header.baseline, width - margin * 2 - header.logoSize - 32);
  ctx.fillStyle = palette.muted;
  ctx.font = `400 ${header.dateSize}px system-ui, sans-serif`;
  ctx.fillText(dates, margin, header.baseline + header.dateSize * 1.8);
}

function drawTotals(ctx: CanvasRenderingContext2D, { report, calendar, layout, palette }: ActivityCardData) {
  const { margin, stats } = layout;
  const columnWidth = (layout.width - margin * 2) / stats.columns;
  const totals = metrics.map(({ key, label }) => ({ label, value: activityNumber.format(report.totals?.[key] ?? 0n) }));

  if (stats.columns < totals.length)
    totals.push({ label: "Active days", value: activityNumber.format(calendar.activeDays) });

  totals.forEach(({ value, label }, index) => {
    const x = margin + (index % stats.columns) * columnWidth;
    const baseline = stats.baseline + Math.floor(index / stats.columns) * stats.rowHeight;
    ctx.fillStyle = palette.ink;
    ctx.font = `700 ${stats.size}px system-ui, sans-serif`;
    ctx.fillText(value, x, baseline, columnWidth - 18);
    ctx.fillStyle = palette.muted;
    ctx.font = `500 ${stats.labelSize}px system-ui, sans-serif`;
    ctx.fillText(label, x, baseline + stats.labelSize * 1.5);
  });
}

function drawLegend(
  ctx: CanvasRenderingContext2D,
  right: number,
  baseline: number,
  size: number,
  palette: ActivityCardPalette,
) {
  ctx.font = `500 ${size}px system-ui, sans-serif`;
  ctx.fillStyle = palette.muted;
  const moreLeft = right - ctx.measureText("More").width;
  const swatchSize = size * 0.7;
  const swatchesLeft = moreLeft - 8 - (swatchSize + 4) * palette.heat.length;
  ctx.fillText("More", moreLeft, baseline);
  ctx.fillText("Less", swatchesLeft - 8 - ctx.measureText("Less").width, baseline);
  palette.heat.forEach((color, index) => {
    ctx.fillStyle = color;
    ctx.fillRect(swatchesLeft + index * (swatchSize + 4), baseline - swatchSize, swatchSize, swatchSize);
  });
}

function drawCalendarBand(
  ctx: CanvasRenderingContext2D,
  { calendar, layout, palette }: ActivityCardData,
  firstWeek: number,
  weeks: number,
  top: number,
  step: number,
) {
  const { labelSize } = layout.calendar;
  const left = layout.margin + labelSize * 3;
  const right = layout.width - layout.margin;
  const cells = calendar.cells.filter(({ week }) => week >= firstWeek && week < firstWeek + weeks);
  const months = calendar.months.filter(({ week }) => week >= firstWeek && week < firstWeek + weeks);
  const firstDay = cells[0]?.day.day;

  if (firstDay && (months[0]?.week ?? Infinity) >= firstWeek + 2)
    months.unshift({ week: firstWeek, label: activityMonth(firstDay) });

  ctx.font = `500 ${labelSize}px system-ui, sans-serif`;
  ctx.fillStyle = palette.muted;

  for (const month of months) {
    const x = left + (month.week - firstWeek) * step;
    ctx.fillText(month.label, Math.min(x, right - ctx.measureText(month.label).width), top - labelSize * 0.55);
  }

  ["Mon", "Wed", "Fri"].forEach((label, index) =>
    ctx.fillText(label, layout.margin, top + index * 2 * step + (step + labelSize * 0.7) / 2),
  );
  const cellSize = step * 0.81;

  for (const cell of cells) {
    ctx.fillStyle = palette.heat[cell.level] ?? palette.heat[0];
    ctx.beginPath();
    ctx.roundRect(
      left + (cell.week - firstWeek) * step,
      top + cell.weekday * step,
      cellSize,
      cellSize,
      cellSize * 0.16,
    );
    ctx.fill();
  }
}

function drawCalendar(ctx: CanvasRenderingContext2D, data: ActivityCardData) {
  const { calendar, layout, metric, palette } = data;
  const { top, bands, bandGap, labelSize } = layout.calendar;
  const right = layout.width - layout.margin;
  const baseline = top - labelSize * 3;
  ctx.fillStyle = palette.ink;
  ctx.font = `600 ${Math.round(labelSize * 1.35)}px system-ui, sans-serif`;
  ctx.fillText(`${metrics.find(({ key }) => key === metric)?.label} per day`, layout.margin, baseline);
  drawLegend(ctx, right, baseline, labelSize, palette);
  const weeks = Math.ceil(calendar.weeks / bands);
  const step = (right - layout.margin - labelSize * 3) / Math.max(weeks, 1);

  for (let band = 0; band < bands; band++)
    drawCalendarBand(ctx, data, band * weeks, weeks, top + band * (step * 7 + bandGap), step);
}

function drawFooter(
  ctx: CanvasRenderingContext2D,
  { calendar, layout, palette, report }: ActivityCardData,
  first: string,
) {
  const { margin, footer } = layout;
  ctx.fillStyle = palette.ink;
  ctx.font = `600 ${footer.size}px system-ui, sans-serif`;
  const active = activityNumber.format(calendar.activeDays);
  const activeLabel = calendar.activeDays === 1 ? "active day" : "active days";
  const streak = `Longest streak ${activityDuration.format(calendar.longestStreak)}`;
  const summary = layout.stats.columns === 5 ? `${active} ${activeLabel}   ·   ${streak}` : streak;
  ctx.fillText(summary, margin, footer.baseline);

  if (report.trackingSince > first) {
    ctx.fillStyle = palette.muted;
    ctx.font = `400 ${footer.noteSize}px system-ui, sans-serif`;
    ctx.fillText(
      `History before ${activityDate(report.trackingSince)} may be incomplete.`,
      margin,
      footer.baseline + footer.noteSize * 2.45,
    );
  }
}

export async function createActivityCard(data: ActivityCardData) {
  const { layout, palette, report } = data;
  const first = report.days[0]?.day;
  const last = report.days.at(-1)?.day;

  if (!first || !last) throw new Error("Missing activity dates");
  const canvas = document.createElement("canvas");
  canvas.width = layout.width;
  canvas.height = layout.height;
  const ctx = canvas.getContext("2d");

  if (!ctx) throw new Error("Canvas is unavailable");
  const tint = activityCardBackgroundTint(palette);
  const wordmark = new Image();
  wordmark.src = useLightWordmark(tint) ? wordmarkLight : wordmarkDark;
  await wordmark.decode();

  drawBackground(ctx, data, tint);
  drawHeader(ctx, data, wordmark, `${activityDate(first)} – ${activityDate(last)} · UTC`);
  drawTotals(ctx, data);
  drawCalendar(ctx, data);
  drawFooter(ctx, data, first);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));

  if (!blob) throw new Error("Could not encode activity image");

  return new File([blob], `canopy-activity-${last}-${layout.value}.png`, { type: blob.type });
}
