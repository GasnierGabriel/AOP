// GET /api/avatars/:id — photo de profil (adresse au nom aléatoire, voir avatars.js). Sans session : une balise <img>
// n'envoie pas l'en-tête Authorization. Mise en cache par le navigateur seulement (jamais par un cache partagé).
const express = require('express');
const avatars = require('../avatars');

const router = express.Router();

router.get('/:id', async (req, res) => {
  const avatar = await avatars.getAvatar(req.params.id);
  if (!avatar) return res.status(404).json({ error: 'Photo introuvable' });
  res.set({
    'Content-Type': 'image/webp',
    'Cache-Control': 'private, max-age=31536000, immutable',
    'X-Content-Type-Options': 'nosniff',
  });
  res.send(avatar.data);
});

module.exports = router;
