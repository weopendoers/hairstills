// A local stand-in for OpenAI. It never contacts a service and is only used by
// browser tests and simulated users. Replies depend on the question, photos and
// earlier turn so a follow-up can be checked.
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

export function readRequest(body) {
  const { input, model, instructions } = typeof body === 'string' ? JSON.parse(body) : body;
  const [context, ...parts] = input[0].content;
  return { ...JSON.parse(context.text), model, instructions, images: parts.filter(part => part.type === 'input_image').length };
}

const angleNames = { top: 'from above', front: 'at the front', crown: 'at the crown', back: 'at the back', part: 'along the part' };
const topicOf = text => /light|lamp|flash/i.test(text) ? 'light' : /doctor|clinic|appoint|dermat/i.test(text) ? 'visit'
  : /part\b|wider|widen/i.test(text) ? 'part' : /hairline|temple|front/i.test(text) ? 'hairline' : /photo|picture|angle|retake/i.test(text) ? 'retake' : '';
const topics = {
  part: ['the light, how damp your hair was, or where the comb line fell can all make a part look wider', 'Start with the **light**: stand in the same place with the flash off, then repeat the photo from straight above.'],
  hairline: ['how firmly the hair is held back and how high the camera sits change where a hairline seems to start', 'Start with the **camera height**: keep it level with your eyebrows and hold your hair back the same way.'],
  light: ['strong light from above makes the scalp stand out, while soft window light shows it less', 'Pick **one window** and use it at a similar time each month.'],
  visit: ['a clinician can look at your scalp directly, which photos cannot replace', 'Bring **two dated photos** of the same angle and a short list of what changed and when.'],
  retake: ['matching distance, tilt and dryness matters more than sharpness', 'Match the **head tilt** first, then the distance.'],
};

export function reply(request) {
  const { question, earlier = [], photos = [], checkIns = [] } = request;
  const lines = [];
  const followUp = earlier.length && (question.length < 90 || /\b(that|those|them|it|first|you said|which)\b/i.test(question));
  const before = earlier.at(-1);
  const topic = topicOf(question) || (before && topicOf(before.question)) || 'retake';
  if (followUp && !(/part|hairline|light/i.test(question) && !/first|those|that|which/i.test(question))) {
    lines.push(`You asked earlier: “${before.question.slice(0, 80)}”. Of the things I listed, ${topics[topic][1][0].toLowerCase()}${topics[topic][1].slice(1)}`);
    lines.push('Change one thing at a time, so you can tell what made the difference.');
  } else {
    if (photos.length > 1) lines.push(`I looked at ${photos.map(item => `**${item.photo}** (${item.date}, ${angleNames[item.angle] ?? item.angle})`).join(' and ')}. More scalp shows in some of these photos than in others.`);
    else if (photos.length) lines.push(`In **${photos[0].photo}** from ${photos[0].date} I can see your hair ${angleNames[photos[0].angle] ?? 'from this angle'}. One photo can’t show a change over time.`);
    else lines.push('You haven’t attached a photo, so I can only answer in general.');
    lines.push(`I can’t tell the cause from photos. Several ordinary things matter here: ${topics[topic][0]}.`);
    if (checkIns.length) lines.push(`Your notes say the hair was ${checkIns.map(item => item.hair ?? 'not recorded').join(' and ')}, which can affect the comparison.`);
    lines.push('Things to try:\n- Repeat the photo with **dry hair**.\n- Use the same light and distance.\n- Compare two photos of the same angle.');
    lines.push('If you are worried, or the change is sudden or your scalp hurts, please see a clinician.');
  }
  return lines.join('\n\n');
}

const frame = event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
const usageFor = text => ({ input_tokens: 1200, output_tokens: Math.ceil(text.length / 4), total_tokens: 1200 + Math.ceil(text.length / 4) });

export function* events(text, usage = usageFor(text)) {
  yield { type: 'response.created', response: { id: 'resp_mock', status: 'in_progress' } };
  yield { type: 'response.output_item.added', output_index: 0, item: { id: 'msg_mock', type: 'message', role: 'assistant', content: [] } };
  for (const delta of text.match(/\S+\s*|\s+/g) ?? []) yield { type: 'response.output_text.delta', item_id: 'msg_mock', output_index: 0, content_index: 0, delta };
  yield { type: 'response.completed', response: { status: 'completed', usage, output: [
    { id: 'msg_mock', type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text }] }] } };
}
export const stream = (text, usage) => [...events(text, usage)].map(frame).join('');

// A complete AI review reply that follows the request's own rules. Every pair looks similar.
export function reviewReply(payload) {
  const { mode, observations, checks } = JSON.parse(payload.input[0].content[0].text);
  const findings = checks.map(({ ref, metric, evidence, differentConditions, requiredIssue }) => {
    const issue = differentConditions ? 'condition' : requiredIssue;
    if (issue) return { check: ref, evidence, outcome: 'cannot_assess', comparability: mode === 'baseline' ? 'single' : 'unusable', uncertainty: 'high', issues: [issue] };
    return { check: ref, evidence, outcome: mode === 'baseline' ? Object.keys(observations[metric].outcomes)[0] : 'similar',
      comparability: mode === 'baseline' ? 'single' : 'matched', uncertainty: 'low', issues: [] };
  });
  return { status: 'completed', usage: { input_tokens: 3000, output_tokens: 400, total_tokens: 3400 }, output: [
    { id: 'msg_mock', type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: JSON.stringify({ findings }) }] }] };
}

// Serves POST /v1/responses word by word. Used by the preview for simulated users.
export async function answer(request, response, delay = 60) {
  let body = '';
  for await (const chunk of request) body += chunk;
  let text;
  try {
    const payload = JSON.parse(body);
    if (payload.text?.format?.name === 'hair_appearance') {
      await wait(4000);
      response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      response.end(JSON.stringify(reviewReply(payload)));
      return;
    }
    text = reply(readRequest(payload));
  } catch {
    response.writeHead(400);
    response.end();
    return;
  }
  response.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store' });
  let open = true;
  response.on('close', () => { open = false; });
  await wait(1200);
  for (const event of events(text)) {
    if (!open) return;
    response.write(frame(event));
    if (event.type.endsWith('delta')) await wait(delay);
  }
  response.end();
}
