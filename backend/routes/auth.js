const express = require('express');
const { Customer } = require('../models');
const { validation, notFound } = require('../lib/errors');
const { escapeRegex } = require('../lib/http');

const router = express.Router();

// POST /auth/login — verifies email/contact_info and checks password against stored password_hash.
router.post('/login', async (req, res) => {
  const identifier = String(req.body?.email ?? req.body?.contact_info ?? '').trim();
  const password = req.body?.password;
  const details = [];
  if (!identifier) details.push({ field: 'email', issue: 'email is required.' });
  if (typeof password !== 'string' || password.length < 6) {
    details.push({ field: 'password', issue: 'password must be at least 6 characters.' });
  }
  if (details.length) throw validation(details);

  // Explicitly select +password_hash since it has select: false in models/index.js
  const customer = await Customer.findOne({
    contact_info: new RegExp(escapeRegex(identifier), 'i'),
  }).select('+password_hash');

  if (!customer) throw notFound('No account found for that email. Register first.');

  if (!customer.password_hash) {
    throw validation([
      { field: 'password', issue: 'No password is set for this account yet. Register a new account or set a password first.' },
    ]);
  }

  if (!customer.verifyPassword(password)) {
    throw validation([{ field: 'password', issue: 'Incorrect password.' }]);
  }

  res.json({ customer: customer.toJSON() });
});

module.exports = router;