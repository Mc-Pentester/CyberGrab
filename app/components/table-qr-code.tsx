"use client";

import { useMemo } from "react";
import qrcode from "qrcode-generator";

export function TableQrCode({ value, label }: { value: string; label: string }) {
  const svg = useMemo(() => {
    const qr = qrcode(0, "M");
    qr.addData(value);
    qr.make();
    const count = qr.getModuleCount();
    const modules: string[] = [];
    for (let row = 0; row < count; row++) {
      for (let column = 0; column < count; column++) {
        if (qr.isDark(row, column)) modules.push(`M${column + 4} ${row + 4}h1v1h-1z`);
      }
    }
    const size = count + 8;
    return `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="320" viewBox="0 0 ${size} ${size}" role="img" aria-label="${label.replace(/[&<>"']/g, "")}" shape-rendering="crispEdges"><rect width="${size}" height="${size}" fill="#fff"/><path d="${modules.join("")}" fill="#111"/></svg>`;
  }, [value, label]);

  return <div className="table-qr-code" dangerouslySetInnerHTML={{ __html: svg }} />;
}
