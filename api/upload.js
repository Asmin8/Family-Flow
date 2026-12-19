export const config = {
  api: { bodyParser: false },
};

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const targetUrl = process.env.MEDIA_UPLOAD_URL;
  const uploadKey = process.env.MEDIA_UPLOAD_KEY;

  if (!targetUrl || !uploadKey) {
    return res.status(500).json({ error: 'Missing server env vars' });
  }

  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = Buffer.concat(chunks);

  const upstream = await fetch(targetUrl, {
    method: 'POST',
    headers: {
      'content-type': req.headers['content-type'] || '',
      'x-upload-key': uploadKey,
    },
    body,
  });

  const text = await upstream.text();
  res.status(upstream.status).setHeader('content-type', 'application/json').send(text);
}
