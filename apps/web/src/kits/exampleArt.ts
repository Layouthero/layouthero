// The pictures of the examples. All are drawn for this project (original work, CC0-1.0): plain
// shapes, no text, no font and nothing loaded from elsewhere. In a place of other proportions a picture
// covers it and loses its edges ("slice"), so no empty strip is left beside it.

const svg = (width: number, height: number, body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" preserveAspectRatio="xMidYMid slice">${body}</svg>`;

/** Three vessels on a table in evening light. */
export const POTTERY_HERO = svg(
  640,
  600,
  `<rect width="640" height="600" fill="#E9D8C3"/><circle cx="470" cy="190" r="128" fill="#F3C48B"/><path d="M0 430H640V600H0Z" fill="#C98B66"/><path d="M0 430H640V446H0Z" fill="#B87751"/>` +
    `<ellipse cx="206" cy="500" rx="138" ry="16" fill="#A5633F"/><path d="M162 214H246L238 268C292 296 318 344 318 392C318 450 276 496 204 496C132 496 90 450 90 392C90 344 116 296 170 268Z" fill="#8F3F22"/><path d="M162 214H246L244 230H164Z" fill="#6F2E18"/><path d="M128 330C142 304 158 290 178 280C158 312 150 350 152 400C132 392 120 360 128 330Z" fill="#B9603D"/><path d="M92 372C160 392 248 392 316 372L318 398C246 418 162 418 90 398Z" fill="#F1E3D0"/>` +
    `<ellipse cx="452" cy="520" rx="120" ry="14" fill="#A5633F"/><path d="M344 404H560C560 470 516 516 452 516C388 516 344 470 344 404Z" fill="#F7EEE1"/><ellipse cx="452" cy="404" rx="108" ry="15" fill="#DCC7AC"/><path d="M356 448C420 464 484 464 548 448L540 470C484 484 420 484 364 470Z" fill="#3F5F57"/>` +
    `<path d="M430 404C424 330 432 282 456 226" stroke="#3F5F57" stroke-width="6" fill="none" stroke-linecap="round"/><path d="M440 316C408 306 392 282 390 252C424 256 442 280 440 316Z" fill="#54786E"/><path d="M438 286C470 280 490 258 494 226C460 230 440 252 438 286Z" fill="#3F5F57"/><path d="M455 232C440 208 444 182 462 160C478 184 476 212 455 232Z" fill="#54786E"/>`,
);

export const POTTERY_BOWL = svg(
  384,
  260,
  `<rect width="384" height="260" fill="#DDE3DA"/><path d="M0 196H384V260H0Z" fill="#C3CDC0"/><ellipse cx="192" cy="212" rx="96" ry="10" fill="#A6B3A3"/><path d="M92 104H292C290 168 250 208 192 208C134 208 94 168 92 104Z" fill="#3F5F57"/><ellipse cx="192" cy="104" rx="100" ry="15" fill="#2C4640"/><path d="M100 138C160 152 224 152 284 138L280 154C224 168 160 168 104 154Z" fill="#F7EEE1"/>`,
);

export const POTTERY_MUG = svg(
  384,
  260,
  `<rect width="384" height="260" fill="#F0DDC4"/><path d="M0 196H384V260H0Z" fill="#E2C6A2"/><ellipse cx="188" cy="214" rx="84" ry="9" fill="#C9A67B"/><path d="M252 104C296 98 314 124 304 152C296 176 272 184 246 178" stroke="#8F3F22" stroke-width="16" fill="none" stroke-linecap="round"/><path d="M116 72H260L252 192C250 204 240 210 226 210H150C136 210 126 204 124 192Z" fill="#B4532F"/><ellipse cx="188" cy="72" rx="72" ry="11" fill="#6F2E18"/><path d="M119 112H257L255 142H121Z" fill="#F7EEE1"/>`,
);

export const POTTERY_VASE = svg(
  384,
  260,
  `<rect width="384" height="260" fill="#E6D7E0"/><path d="M0 196H384V260H0Z" fill="#D0BAC8"/><ellipse cx="192" cy="220" rx="70" ry="9" fill="#B79BAC"/><path d="M168 44H216L212 88C244 104 262 130 262 158C262 194 234 216 192 216C150 216 122 194 122 158C122 130 140 104 172 88Z" fill="#6B4A5E"/><path d="M168 44H216L215 56H169Z" fill="#4E3444"/><path d="M146 138C154 118 164 108 178 100C166 122 162 146 166 176C150 168 142 154 146 138Z" fill="#8A6379"/>`,
);

/** A valley with a lake, for the phone app. */
export const TRAIL_VALLEY = svg(
  342,
  220,
  `<rect width="342" height="220" fill="#CFE6EA"/><circle cx="262" cy="52" r="24" fill="#FBE3A6"/><path d="M0 132L62 66L106 112L166 34L236 118L276 80L342 140V220H0Z" fill="#7FA9A6"/><path d="M166 34L190 63L172 74L158 62L146 60Z" fill="#F6FBFA"/><path d="M62 66L78 83L64 90L48 81Z" fill="#F6FBFA"/><path d="M0 152L58 124L132 162L214 118L342 166V220H0Z" fill="#3E7F63"/><path d="M118 220C132 190 176 176 236 178C280 180 318 190 342 200V220Z" fill="#9ED0D8"/><path d="M0 178L46 164L112 196L128 220H0Z" fill="#1F5A42"/><path d="M34 176L44 142L54 176ZM62 186L72 150L82 186Z" fill="#143D2D"/>`,
);

export const TRAIL_FOREST = svg(
  342,
  220,
  `<rect width="342" height="220" fill="#F6E3C3"/><circle cx="82" cy="66" r="28" fill="#F2B56B"/><path d="M0 142C70 104 132 112 194 134C250 152 300 142 342 120V220H0Z" fill="#A9BE86"/><path d="M0 178C80 152 200 158 342 178V220H0Z" fill="#5C8A55"/><path d="M196 176L222 84L248 176ZM240 180L268 72L296 180ZM144 180L166 110L188 180Z" fill="#2B5E40"/><path d="M40 220C96 192 128 190 136 168C142 186 120 200 98 220Z" fill="#F3DCB2"/>`,
);
