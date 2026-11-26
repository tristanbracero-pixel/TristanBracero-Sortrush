var express = require('express');
var path = require('path');
var router = express.Router();

/* GET home page: the SortRush game. */
router.get('/', function(req, res, next) {
  res.sendFile(path.join(__dirname, '..', 'public', 'index.html'));
});

module.exports = router;
