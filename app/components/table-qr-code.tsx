"use client";

import { useMemo } from "react";
import * as qrcodeModule from "qrcode-generator";

type QrMatrix = {
  addData(value: string): void;
  make(): void;
  getModuleCount(): number;
  isDark(row: number, column: number): boolean;
};
type QrFactory = (typeNumber: 0, errorCorrectionLevel: "M") => QrMatrix;

export function TableQrCode({ value, label }: { value: string; label: string }) {
  const path = useMemo(() => {
    const createQr = (qrcodeModule as unknown as { qrcode: QrFactory }).qrcode;
    const qr = createQr(0, "M");
    qr.addData(value);
    qr.make();
    const count = qr.getModuleCount();
    const modules: string[] = [];
    for (let row = 0; row < count; row++) {
      for (let column = 0; column < count; column++) {
        if (qr.isDark(row, column)) modules.push(`M${column + 4} ${row + 4}h1v1h-1z`);
      }
    }
    return { path: modules.join(""), size: count + 8 };
  }, [value]);

  return (
    <div className="table-qr-code">
      <svg xmlns="http://www.w3.org/2000/svg" width="320" height="320" style={{ display: "block", width: "min(100%, 320px)", height: "auto", margin: "0 auto" }} viewBox={`0 0 ${path.size} ${path.size}`} role="img" aria-label={label} shapeRendering="crispEdges">
        <title>{label}</title>
        <rect width={path.size} height={path.size} fill="#fff" />
        <path d={path.path} fill="#111" />
      </svg>
    </div>
  );
}
