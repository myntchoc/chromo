import { type CSSProperties, useState } from "react";
import type { RenderingFont, TypographyDirection, LetteringAsset } from "../../shared/typography";
import type { albumFonts } from "./album-fonts";
import { typographyAsset } from "./typography";

export function TypographyTitle({ text, direction, family, face, axes, lettering, bundledFont, accessible = false }: {
  text: string;
  direction: TypographyDirection;
  family?: string;
  face?: RenderingFont;
  bundledFont?: (typeof albumFonts)[keyof typeof albumFonts];
  axes?: Record<string, number>;
  lettering?: LetteringAsset;
  accessible?: boolean;
}) {
  const [failed, setFailed] = useState<string>();
  const asset = !accessible && lettering?.text === text && failed !== lettering.hash ? lettering : undefined;
  const coordinates = face?.axes.flatMap(({ tag, min, max }) => {
    const value = axes?.[tag];
    return value !== undefined && min <= value && value <= max ? [`"${tag}" ${value}`] : [];
  }).join(", ");
  const expressiveWeight = direction.material === "chrome" || direction.material === "metal" ? 650 :
    direction.material === "neon" || direction.material === "foil" ? 525 : undefined;
  const style: CSSProperties & Record<`--${string}`, string> = {
    "--type-tracking": `${direction.tracking}em`, "--type-texture": String(direction.texture),
    "--type-slant": `${direction.slant}deg`, "--type-width": String(direction.width),
    ...(expressiveWeight && { fontWeight: expressiveWeight }),
    ...(!accessible && direction.letterCase && { textTransform: direction.letterCase }),
    ...(!accessible && bundledFont && {
      fontFamily: bundledFont.family, fontStyle: bundledFont.style, fontWeight: 400,
    }),
    ...(family && face && {
      fontFamily: `"${family}", var(--reading-family, system-ui), sans-serif`, fontStyle: face.italic ? "italic" : "normal",
      fontWeight: face.weight, fontVariationSettings: coordinates || "normal",
    }),
  };
  return <span className="album-typography-title" dir="auto" data-material={direction.material}
    data-complex={/[^\p{Script_Extensions=Latin}\p{Script_Extensions=Common}\p{Script_Extensions=Inherited}]/u.test(text) || undefined}
    data-composition={direction.composition} style={style}>
    {asset ? <img src={typographyAsset(asset.hash)} alt={text} width={asset.width} height={asset.height}
      onError={() => setFailed(asset.hash)} /> : text}
  </span>;
}
