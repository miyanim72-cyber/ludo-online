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
    for (let i = 0; i < 5; i++) code += chars[Math.floor(Math.random() * chars.length)];
  } while (rooms.has(code));
  return code;
}

function newPieces() {
  return [-1, -1, -1, -1];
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
    currentColor: room.started ? room.players[room.turnIndex]?.color : null,
    dice:
