/**
 * "Download SVG" and "Download PNG" for the evaluation charts, so they can go straight into the
 * video and the write-up (task 10: "charts exported").
 */

/** The chart as a standalone SVG file. */
export function svgFile(svg: SVGSVGElement): string {
  const copy = svg.cloneNode(true) as SVGSVGElement;
  copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  for (const node of copy.querySelectorAll('[tabindex]')) node.removeAttribute('tabindex');
  return `<?xml version="1.0" encoding="UTF-8"?>\n${new XMLSerializer().serializeToString(copy)}`;
}

function save(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadSvg(svg: SVGSVGElement, name: string) {
  save(new Blob([svgFile(svg)], { type: 'image/svg+xml' }), `${name}.svg`);
}

/** Draws the SVG onto a canvas at twice its size, so the PNG stays sharp in a 1080p video. */
export function downloadPng(svg: SVGSVGElement, name: string, scale = 2) {
  const width = Number(svg.getAttribute('width'));
  const height = Number(svg.getAttribute('height'));
  const url = URL.createObjectURL(new Blob([svgFile(svg)], { type: 'image/svg+xml' }));
  const image = new Image();
  image.onload = () => {
    const canvas = document.createElement('canvas');
    canvas.width = width * scale;
    canvas.height = height * scale;
    const context = canvas.getContext('2d');
    if (!context) return;
    context.scale(scale, scale);
    context.drawImage(image, 0, 0, width, height);
    URL.revokeObjectURL(url);
    canvas.toBlob((blob) => blob && save(blob, `${name}.png`), 'image/png');
  };
  image.src = url;
}
