// Generate the Jigsaw picture set with Gemini image on Vertex AI (JLT project).
//
//   node scripts/gen-puzzle-images.mjs            # every picture not generated yet
//   node scripts/gen-puzzle-images.mjs cat farm   # only these ids (re-draws them)
//
// Auth, first one that is set:
//   VERTEX_API_KEY   a Vertex AI API key (express mode)
//   GEMINI_API_KEY   a Gemini API (AI Studio) key
//   VERTEX_KEY_FILE  a service-account key file with Vertex AI User on its
//                    project (default ~/thai-scanner-key.json)
// Raw model output is kept in scripts/.puzzle-raw/ (gitignored). The game files
// are public/puzzles/<id>.webp, all exactly 1200x900, plus <id>-thumb.webp.
import { createSign } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const RAW = resolve(ROOT, 'scripts/.puzzle-raw');
const OUT = resolve(ROOT, 'public/puzzles');
const KEY_FILE = process.env.VERTEX_KEY_FILE ?? resolve(homedir(), 'thai-scanner-key.json');
const MODEL = process.env.VERTEX_IMAGE_MODEL ?? 'gemini-3.1-flash-image';
const SIZE = { width: 1200, height: 900 }; // every picture, 4:3 (docs/decisions.md D-014)

// id -> what the picture shows. Keep ids in sync with src/jigsaw/data.ts.
export const PICTURES = {
  cat: 'a fluffy orange kitten playing with a ball of pink yarn on a patterned rug, in a cosy living room with a sofa, cushions, a potted plant and a window',
  rabbit: 'a white bunny with a blue bow eating a carrot in a vegetable garden, with rows of cabbages and carrots, a wooden fence, a watering can and butterflies',
  elephant: 'a happy baby elephant spraying water from its trunk beside a jungle pond, with big leaves, colourful birds, flowers and a small waterfall',
  lion: 'a friendly lion cub with a fluffy mane sitting on a rock in the savanna, with an acacia tree, a giraffe and zebras far away, tall grass and a big sunset sky with clouds',
  fish: 'an underwater coral reef with a smiling clownfish, a sea turtle, a starfish, a seahorse, bubbles, colourful corals and seaweed',
  penguin: 'three little penguins sliding on ice near an igloo, with snowy hills, a fishing hole, a red scarf, pine trees and northern lights in the sky',
  farm: 'a farm morning with a red barn, a cow, a pig, a hen with chicks, a tractor, a sunflower patch, a windmill and rolling green hills',
  picnic: 'a family picnic in a park: a checked blanket with a basket, sandwiches, fruit and juice, a kite flying, a big tree, a duck pond and balloons',
  beach: 'a day at the beach: a little girl building a sandcastle, a striped umbrella, a beach ball, a crab, a sailboat on the sea, seagulls and palm trees',
  birthday: 'a birthday party in a decorated room: a big cake with candles on a table, wrapped presents, balloons, bunting flags, party hats and a teddy bear',
  rain: 'a rainy day in a small town street: a little girl in a yellow raincoat and red boots jumping in a puddle with an umbrella, a frog, a snail, shop fronts, flower pots and a rainbow',
  train: 'a colourful steam train crossing a stone bridge over a river, with carriages of different colours, mountains, a tunnel, pine trees, a station house and puffy steam clouds',
};

const prompt = (what) => `A children's picture-book illustration of ${what}.

Purpose: this picture is cut into jigsaw puzzle pieces (4 to 24 pieces) for a 3-year-old girl. Every piece must show something recognisable, so the whole frame is filled with varied detail, colour and texture from edge to edge. Large areas such as sky, ground or water are broken up with clouds, plants, patterns and small friendly objects, so that no two regions of the picture look alike. The picture itself is one continuous, uncut painting: the cutting happens later in the game, so the artwork shows no puzzle-piece outlines or seams.

Style, the same for every picture in this set:
- Soft, warm, hand-painted gouache storybook look with clean rounded shapes and gentle dark-plum outlines.
- A bright, cheerful pastel palette (pink, lavender, mint, butter yellow, sky blue, peach) with a few saturated accents.
- Cute, friendly characters with simple smiling faces. Everything is calm, safe and happy.
- A wordless picture: all signs and surfaces are plain or carry simple pictograms.

Frame: a wide full-bleed scene that fills the whole 4:3 landscape frame right to its edges, painted corner to corner. The main subject is large and slightly off-centre, with distinct things in every corner of the frame.`;

/** Where to send the request and which headers authorise it. */
async function endpoint() {
  const model = `publishers/google/models/${MODEL}:generateContent`;
  if (process.env.VERTEX_API_KEY) {
    return { url: `https://aiplatform.googleapis.com/v1/${model}`, headers: { 'x-goog-api-key': process.env.VERTEX_API_KEY } };
  }
  if (process.env.GEMINI_API_KEY) {
    return {
      url: `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`,
      headers: { 'x-goog-api-key': process.env.GEMINI_API_KEY },
    };
  }
  const { token, project } = await accessToken();
  return {
    url: `https://aiplatform.googleapis.com/v1/projects/${project}/locations/global/${model}`,
    headers: { Authorization: `Bearer ${token}` },
  };
}

function accessToken() {
  const key = JSON.parse(readFileSync(KEY_FILE, 'utf8'));
  const now = Math.floor(Date.now() / 1000);
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const unsigned = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({
    iss: key.client_email,
    scope: 'https://www.googleapis.com/auth/cloud-platform',
    aud: key.token_uri,
    iat: now,
    exp: now + 3600,
  })}`;
  const sig = createSign('RSA-SHA256').update(unsigned).sign(key.private_key, 'base64url');
  return fetch(key.token_uri, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${unsigned}.${sig}`,
    }),
  })
    .then((r) => r.json())
    .then((j) => {
      if (!j.access_token) throw new Error(`no token: ${JSON.stringify(j).slice(0, 300)}`);
      return { token: j.access_token, project: key.project_id };
    });
}

async function generate({ url, headers }, what) {
  const body = JSON.stringify({
    contents: [{ role: 'user', parts: [{ text: prompt(what) }] }],
    generationConfig: {
      responseModalities: ['IMAGE'],
      imageConfig: { aspectRatio: '4:3', imageSize: '1K' },
    },
  });
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body,
    });
    const json = await res.json().catch(() => ({}));
    // Gemini 3 image models may send draft images marked "thought" first.
    const img = json.candidates?.[0]?.content?.parts
      ?.filter((p) => p.inlineData && !p.thought)
      .pop();
    if (img) return Buffer.from(img.inlineData.data, 'base64');
    const retryable = res.status === 429 || res.status >= 500 || res.ok;
    if (!retryable || attempt === 5) {
      throw new Error(`HTTP ${res.status}: ${JSON.stringify(json).slice(0, 400)}`);
    }
    await new Promise((r) => setTimeout(r, 10_000 * (attempt + 1)));
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  mkdirSync(RAW, { recursive: true });
  mkdirSync(OUT, { recursive: true });
  const asked = process.argv.slice(2);
  const unknown = asked.filter((id) => !PICTURES[id]);
  if (unknown.length) throw new Error(`unknown picture id: ${unknown.join(', ')}`);
  const ids = asked.length ? asked : Object.keys(PICTURES).filter((id) => !existsSync(`${RAW}/${id}.png`));
  const auth = ids.length ? await endpoint() : null;
  const failed = [];
  await Promise.all(
    ids.map(async (id) => {
      try {
        writeFileSync(`${RAW}/${id}.png`, await generate(auth, PICTURES[id]));
        console.log(`drew ${id}`);
      } catch (e) {
        failed.push(id);
        console.error(`FAILED ${id}: ${e.message}`);
      }
    }),
  );
  // Same size for all: cover-crop to exactly 1200x900.
  for (const id of Object.keys(PICTURES)) {
    if (!existsSync(`${RAW}/${id}.png`)) continue;
    await sharp(`${RAW}/${id}.png`).resize({ ...SIZE, fit: 'cover' }).webp({ quality: 82 }).toFile(`${OUT}/${id}.webp`);
    await sharp(`${RAW}/${id}.png`).resize({ width: 360, height: 270, fit: 'cover' }).webp({ quality: 80 }).toFile(`${OUT}/${id}-thumb.webp`);
  }
  if (failed.length) process.exit(1);
}
