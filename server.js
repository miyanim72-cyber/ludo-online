const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const path = require("path");

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: "*" } });

app.use(express.static(path.join(__dirname, "public")));

const PLAYER_COLORS = ["red", "green", "yellow", "blue"];
const TRACK_LENGTH = 52;
const HOME_STEPS = 6;

const START_INDEX = { red: 0, green: 13, yellow: 26, blue: 39 };
const SAFE_CELLS = new Set([0, 13, 26, 39]);

const rooms = new Map();

function makeCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code;
  do {
    code = "";
    for (let i = 0; i < 5; i++) {
      code += chars[Math.floor(Math.random() * chars.length)];
    }
  } while (rooms.has(code));
  return code;
}

function createRoom() {
  return {
    players: [],
    pieces: {},
    turnIndex: 0,
    dice: null,
    winner: null,
    sixesInRow: 0,
    started: false,
  };
}

function publicState(room) {
  return {
    players: room.players,
    pieces: room.pieces,
    currentColor: room.started ? room.players[room.turnIndex].color : null,
    dice: room.dice,
    winner: room.winner,
    started: room.started,
  };
}

function currentPlayer(room) {
  return room.players[room.turnIndex];
}

function movePosition(color, pos, steps) {
  if (pos === -1) {
    return steps === 6 ? START_INDEX[color] : null;
  }
  if (pos >= 106) return null;
  if (pos >= 100) {
    const target = pos - 100 + steps;
    if (target > HOME_STEPS) return null;
    return target === HOME_STEPS ? 106 : 100 + target;
  }
  const start = START_INDEX[color];
  const traveled = (pos - start + TRACK_LENGTH) % TRACK_LENGTH;
  const newTraveled = traveled + steps;
  if (newTraveled > TRACK_LENGTH - 1) {
    const homeSteps = newTraveled - (TRACK_LENGTH - 1);
    if (homeSteps > HOME_STEPS) return null;
    return homeSteps === HOME_STEPS ? 106 : 100 + homeSteps;
  }
  return (start + newTraveled) % TRACK_LENGTH;
}

function hasAnyMove(room, color, dice) {
  return room.pieces[color].some((p) => movePosition(color, p, dice) !== null);
}

function nextTurn(room) {
  room.turnIndex = (room.turnIndex + 1) % room.players.length;
  room.sixesInRow = 0;
}

function broadcast(code, room) {
  io.to(code).emit("state", publicState(room));
}

function joinRoom(socket, room, code, name, cb) {
  const color = PLAYER_COLORS[room.players.length];
  room.players.push({
    id: socket.id,
    name: String(name || "Игрок").slice(0, 20),
    color: color,
  });
  room.pieces[color] = [-1, -1, -1, -1];
  socket.join(code);
  socket.data.code = code;
  broadcast(code, room);
  if (cb) cb({ ok: true, code: code, color: color });
}

io.on("connection", (socket) => {
  socket.on("create", (data, cb) => {
    const code = makeCode();
    const room = createRoom();
    rooms.set(code, room);
    joinRoom(socket, room, code, data.name, cb);
  });

  socket.on("join", (data, cb) => {
    const room = rooms.get(data.code);
    if (!room) return cb && cb({ error: "Комната не найдена" });
    if (room.players.length >= 4) return cb && cb({ error: "Комната заполнена" });
    if (room.started) return cb && cb({ error: "Партия уже идёт" });
    joinRoom(socket, room, data.code, data.name, cb);
  });

  socket.on("start", (data, cb) => {
    const room = rooms.get(data.code);
    if (!room) return cb && cb({ error: "Нет комнаты" });
    if (room.players.length < 2) return cb && cb({ error: "Нужно минимум 2 игрока" });
    room.started = true;
    room.turnIndex = 0;
    room.dice = null;
    broadcast(data.code, room);
    if (cb) cb({ ok: true });
  });

  socket.on("roll", (data, cb) => {
    const room = rooms.get(data.code);
    if (!room || !room.started || room.winner) {
      return cb && cb({ error: "Ход недоступен" });
    }
    const player = currentPlayer(room);
    if (player.id !== socket.id) return cb && cb({ error: "Сейчас не ваш ход" });
    if (room.dice !== null) return cb && cb({ error: "Сначала сделайте ход" });

    const dice = 1 + Math.floor(Math.random() * 6);
    room.dice = dice;
    if (dice === 6) {
      room.sixesInRow++;
    } else {
      room.sixesInRow = 0;
    }

    if (room.sixesInRow === 3) {
      room.sixesInRow = 0;
      room.dice = null;
      nextTurn(room);
    } else if (!hasAnyMove(room, player.color, dice)) {
      room.dice = null;
      nextTurn(room);
    }

    broadcast(data.code, room);
    if (cb) cb({ ok: true, dice: dice });
  });

  socket.on("move", (data, cb) => {
    const room = rooms.get(data.code);
    if (!room || !room.started || room.winner) {
      return cb && cb({ error: "Ход недоступен" });
    }
    const player = currentPlayer(room);
    if (player.id !== socket.id) return cb && cb({ error: "Сейчас не ваш ход" });
    if (room.dice === null) return cb && cb({ error: "Сначала бросьте кубик" });

    const pieceIndex = data.pieceIndex;
    if (!Number.isInteger(pieceIndex) || pieceIndex < 0 || pieceIndex > 3) {
      return cb && cb({ error: "Неверная фишка" });
    }

    const color = player.color;
    const pos = room.pieces[color][pieceIndex];
    const newPos = movePosition(color, pos, room.dice);
    if (newPos === null) return cb && cb({ error: "Этой фишкой нельзя сходить" });

    if (newPos < 100 && !SAFE_CELLS.has(newPos)) {
      PLAYER_COLORS.forEach((other) => {
        if (other === color || !room.pieces[other]) return;
        room.pieces[other] = room.pieces[other].map((p) => (p === newPos ? -1 : p));
      });
    }

    room.pieces[color][pieceIndex] = newPos;

    if (room.pieces[color].every((p) => p === 106)) {
      room.winner = color;
      room.dice = null;
      broadcast(data.code, room);
      return cb && cb({ ok: true, winner: color });
    }

    const extraTurn = room.dice === 6 || newPos === 106;
    room.dice = null;
    if (!extraTurn) nextTurn(room);

    broadcast(data.code, room);
    if (cb) cb({ ok: true });
  });

  socket.on("disconnect", () => {
    for (const [code, room] of rooms) {
      const idx = room.players.findIndex((p) => p.id === socket.id);
      if (idx === -1) continue;
      if (!room.started) {
        room.players.splice(idx, 1);
        if (room.players.length === 0) {
          rooms.delete(code);
        } else {
          broadcast(code, room);
        }
      }
    }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log("Лудо запущено на порту " + PORT));
