const DIGITS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** Zero-based, as in the source map. Columns count UTF-16 units. */
export interface SourcePosition {
  /** Column in the generated line. */
  readonly column: number;
  readonly source: number;
  readonly line: number;
  readonly sourceColumn: number;
}

/** Decodes the "mappings" of a source map into the positions of each generated line. */
export function sourcePositions(mappings: string): readonly (readonly SourcePosition[])[] {
  let source = 0;
  let line = 0;
  let sourceColumn = 0;

  return mappings.split(";").map((segments) => {
    const positions: SourcePosition[] = [];
    let column = 0;

    for (const segment of segments ? segments.split(",") : []) {
      const [columns, sources, lines, sourceColumns] = numbers(segment);
      column += columns ?? 0;

      if (sources === undefined || lines === undefined || sourceColumns === undefined) continue;
      source += sources;
      line += lines;
      sourceColumn += sourceColumns;
      positions.push({ column, source, line, sourceColumn });
    }

    return positions;
  });
}

function numbers(segment: string): number[] {
  const values: number[] = [];
  let value = 0;
  let shift = 0;

  for (const character of segment) {
    const digit = DIGITS.indexOf(character);
    value |= (digit & 31) << shift;
    shift += 5;

    if (digit & 32) continue;
    values.push(value & 1 ? -(value >>> 1) : value >>> 1);
    value = 0;
    shift = 0;
  }

  return values;
}
