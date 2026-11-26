/* =====================================================================
   SortRush — real-time match server (Socket.IO)
   ---------------------------------------------------------------------
   Event-driven on the server too: nothing runs in a loop, every action
   is a handler reacting to a socket event.

   Client → Server events          Server → Client events
   ----------------------          ----------------------
   room:join   {room, name, mode}  room:joined {room, isHost, peer, mode}
   match:start {mode}   (host)     room:full   {room}
   progress    {score, correct}    peer:joined {id, name}
   disconnect  (built-in)          peer:left   {id, isHost}
                                   match:start {seed, mode}
                                   opponent:progress {score, correct}
                                   match:over  {winner, reason, scores}
   ===================================================================== */

const TARGET = 20;                         // must match TARGET in public/javascripts/game.js
const MODES = ['recycle', 'shapes', 'food'];
const rooms = new Map();                   // code -> room object

function cleanRoomCode(code) {
  return String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8) || 'ROOM1';
}
function cleanName(name) {
  return String(name || '').trim().slice(0, 14) || 'Player';
}

module.exports = function attachSortRush(io) {
  io.on('connection', socket => {
    console.log(`[sortrush] connected    ${socket.id}`);

    /* ---------- joining a room ---------- */
    socket.on('room:join', data => {
      const code = cleanRoomCode(data && data.room);
      const name = cleanName(data && data.name);
      leaveCurrentRoom(socket);           // in case they were in another room

      let room = rooms.get(code);
      if (!room) {
        room = { code, players: [], hostId: socket.id, mode: 'recycle', inProgress: false, scores: {} };
        rooms.set(code, room);
      }
      if (room.players.length >= 2) {
        socket.emit('room:full', { room: code });
        return;
      }

      if (room.hostId === socket.id && MODES.includes(data && data.mode)) room.mode = data.mode;
      const player = { id: socket.id, name };
      room.players.push(player);
      socket.join(code);
      socket.data.room = code;

      const peer = room.players.find(p => p.id !== socket.id) || null;
      socket.emit('room:joined', { room: code, isHost: room.hostId === socket.id, peer, mode: room.mode });
      socket.to(code).emit('peer:joined', player);
      console.log(`[sortrush] ${name} joined room ${code} (${room.players.length}/2)`);
    });

    /* ---------- host starts a match ---------- */
    socket.on('match:start', data => {
      const room = rooms.get(socket.data.room);
      if (!room || room.hostId !== socket.id || room.players.length < 2) return;
      if (MODES.includes(data && data.mode)) room.mode = data.mode;

      room.inProgress = true;
      room.scores = {};
      room.players.forEach(p => { room.scores[p.id] = 0; });
      const seed = Math.floor(Math.random() * 1e9);   // same seed → same item sequence for both
      io.to(room.code).emit('match:start', { seed, mode: room.mode });
      console.log(`[sortrush] match started in ${room.code} (${room.mode})`);
    });

    /* ---------- a player sorted an item ---------- */
    socket.on('progress', data => {
      const room = rooms.get(socket.data.room);
      if (!room || !room.inProgress) return;

      const prev = room.scores[socket.id] || 0;
      const score = Number(data && data.score);
      // Basic validation: a single sort can only move the score by one step
      if (!Number.isInteger(score) || Math.abs(score - prev) > 1 || score < 0) return;

      room.scores[socket.id] = score;
      socket.to(room.code).emit('opponent:progress', { score, correct: !!(data && data.correct) });

      // The server decides the winner, so there are never two winners
      if (score >= TARGET) {
        room.inProgress = false;
        io.to(room.code).emit('match:over', { winner: socket.id, reason: 'finished', scores: room.scores });
        console.log(`[sortrush] match over in ${room.code}`);
      }
    });

    /* ---------- leaving ---------- */
    socket.on('room:leave', () => leaveCurrentRoom(socket));
    socket.on('disconnect', () => {
      leaveCurrentRoom(socket);
      console.log(`[sortrush] disconnected ${socket.id}`);
    });
  });

  function leaveCurrentRoom(socket) {
    const code = socket.data.room;
    const room = code && rooms.get(code);
    socket.data.room = null;
    if (!room) return;

    socket.leave(code);
    room.players = room.players.filter(p => p.id !== socket.id);
    if (room.players.length === 0) { rooms.delete(code); return; }

    const remaining = room.players[0];
    if (room.inProgress) {
      room.inProgress = false;
      io.to(code).emit('match:over', { winner: remaining.id, reason: 'forfeit', scores: room.scores });
    }
    room.hostId = remaining.id;           // remaining player becomes host
    io.to(code).emit('peer:left', { id: socket.id, isHost: true });
  }
};
