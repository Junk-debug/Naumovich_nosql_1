// part3_indexes.js
// Запуск: mongosh "$MONGO_URI" --quiet --file part3_indexes.js
//
// Скрипт ідемпотентний: на початку видаляє всі індекси tracks, крім _id,
// тому explain() "до" завжди показує план без наших індексів.

db = db.getSiblingDB("spotify");

// ----------------------------------------------------------------------
// Допоміжні функції: стисло виводимо ключові поля explain("executionStats")
// ----------------------------------------------------------------------
function planStages(node, acc = []) {
  if (!node) return acc;
  let label = node.stage;
  if (node.indexName) label += `(${node.indexName})`;
  acc.push(label);
  if (node.inputStage) planStages(node.inputStage, acc);
  if (node.inputStages) node.inputStages.forEach(s => planStages(s, acc));
  return acc;
}

function summarize(title, explain) {
  const qp = explain.queryPlanner;
  // у новому рушії (SBE) план лежить у winningPlan.queryPlan
  const winning = qp.winningPlan.queryPlan || qp.winningPlan;
  const es = explain.executionStats;
  print(`\n--- ${title} ---`);
  printjson({
    winningPlan: planStages(winning).join(" <- "),
    rejectedPlans: (qp.rejectedPlans || []).length,
    nReturned: es.nReturned,
    totalKeysExamined: es.totalKeysExamined,
    totalDocsExamined: es.totalDocsExamined,
    executionTimeMillis: es.executionTimeMillis
  });
}

db.tracks.dropIndexes(); // _id_ не видаляється
print("Індекси на старті: " + JSON.stringify(db.tracks.getIndexes().map(i => i.name)));


// ======================================================================
// Завдання 1. Аналіз запиту та індексація
// ======================================================================
print("\n=== Завдання 1 ===");

const q1 = { track_genre: "pop", "audio_features.danceability": { $gte: 0.7 } };
const s1 = { popularity: -1 };

summarize("Запит 1 БЕЗ індексу",
  db.tracks.find(q1).sort(s1).explain("executionStats"));

// Правило ESR (Equality -> Sort -> Range):
//   track_genre   — точний збіг (Equality),
//   popularity    — поле сортування (Sort), порядок -1 як у запиті,
//   danceability  — діапазон (Range).
// Так індекс одразу віддає документи у потрібному порядку,
// і стадія SORT у пам'яті зникає.
db.tracks.createIndex(
  { track_genre: 1, popularity: -1, "audio_features.danceability": 1 },
  { name: "genre_popularity_danceability" }
);

summarize("Запит 1 З індексом genre_popularity_danceability",
  db.tracks.find(q1).sort(s1).explain("executionStats"));

// Для порівняння: "очевидний" індекс (поля фільтра, потім сортування)
// теж працює, але залишає сортування в пам'яті. hint() змушує використати саме його.
db.tracks.createIndex(
  { track_genre: 1, "audio_features.danceability": 1, popularity: -1 },
  { name: "genre_danceability_popularity" }
);
summarize("Запит 1 з альтернативним індексом (hint, E-R-S порядок)",
  db.tracks.find(q1).sort(s1).hint("genre_danceability_popularity").explain("executionStats"));
db.tracks.dropIndex("genre_danceability_popularity");


// ======================================================================
// Завдання 2. Індекс для пошуку музики для роботи
// ======================================================================
print("\n=== Завдання 2 ===");

const q2 = {
  explicit: false,
  "audio_features.instrumentalness": { $gt: 0.5 },
  "audio_features.speechiness": { $lt: 0.1 }
};

summarize("Запит 2 БЕЗ індексу",
  db.tracks.find(q2).explain("executionStats"));

// explicit — точний збіг, тому йде першим; далі два діапазони.
// instrumentalness перед speechiness, бо умова instrumentalness > 0.5
// значно вибірковіша (під неї підпадає менше документів), ніж speechiness < 0.1.
db.tracks.createIndex(
  { explicit: 1, "audio_features.instrumentalness": 1, "audio_features.speechiness": 1 },
  { name: "explicit_instrumentalness_speechiness" }
);

summarize("Запит 2 З індексом explicit_instrumentalness_speechiness",
  db.tracks.find(q2).explain("executionStats"));

print("Вибірковість умов (кількість документів):");
printjson({
  "explicit=false": db.tracks.countDocuments({ explicit: false }),
  "instrumentalness>0.5": db.tracks.countDocuments({ "audio_features.instrumentalness": { $gt: 0.5 } }),
  "speechiness<0.1": db.tracks.countDocuments({ "audio_features.speechiness": { $lt: 0.1 } }),
  "усі три": db.tracks.countDocuments(q2)
});


// ======================================================================
// Завдання 3. Покривний запит (covered query)
// ======================================================================
print("\n=== Завдання 3 ===");

const q3 = { track_genre: "pop", popularity: { $gte: 70 } };

summarize("Запит 3 як у завданні (без проєкції)",
  db.tracks.find(q3).explain("executionStats"));

summarize("Запит 3 з проєкцією лише на поля індексу, без _id",
  db.tracks.find(q3, { _id: 0, track_genre: 1, popularity: 1 }).explain("executionStats"));

print("\nПідсумкові індекси: " + JSON.stringify(db.tracks.getIndexes().map(i => i.name)));
