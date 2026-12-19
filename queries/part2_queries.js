// queries/part2_queries.js
// Запуск: mongosh "$MONGO_URI" --quiet --file queries/part2_queries.js

db = db.getSiblingDB("spotify");

// У датасеті той самий трек (track_id) часто повторюється під кількома жанрами
// (наприклад, і в "pop", і в "dance"). Тому поруч із кількістю документів
// виводимо кількість унікальних треків.
function countUnique(filter) {
  return db.tracks.distinct("track_id", filter).length;
}


// ======================================================================
// Завдання 1. Треки для вечірки
// danceability > 0.7, energy > 0.7, тривалість 3–5 хв (180000–300000 мс)
// ======================================================================
print("\n=== Завдання 1. Треки для вечірки ===");

const partyFilter = {
  "audio_features.danceability": { $gt: 0.7 },
  "audio_features.energy": { $gt: 0.7 },
  duration_ms: { $gte: 180000, $lte: 300000 }
};

print("Документів: " + db.tracks.countDocuments(partyFilter) +
      ", унікальних треків: " + countUnique(partyFilter));
print("Топ-10 за популярністю:");

db.tracks.aggregate([
  { $match: partyFilter },
  // прибираємо дублікати одного треку з різних жанрів
  { $sort: { popularity: -1, track_id: 1 } },
  { $group: { _id: "$track_id", doc: { $first: "$$ROOT" } } },
  { $replaceWith: "$doc" },
  { $sort: { popularity: -1, track_name: 1 } },
  { $limit: 10 },
  {
    $project: {
      _id: 0,
      track_name: 1,
      artists: 1,
      popularity: 1,
      duration_sec: 1,
      danceability: "$audio_features.danceability",
      energy: "$audio_features.energy"
    }
  }
]).forEach(printjson);


// ======================================================================
// Завдання 2. Виконавці, у яких усі треки популярні
// мінімум 3 треки, мінімальна популярність >= 60; топ-20
// ======================================================================
print("\n=== Завдання 2. Виконавці, у яких усі треки популярні ===");

db.tracks.aggregate([
  // кожен співавтор отримує трек у свій "залік"
  { $unwind: "$artists" },
  // один і той самий трек у кількох жанрах рахуємо один раз
  {
    $group: {
      _id: { artist: "$artists", track_id: "$track_id" },
      popularity: { $max: "$popularity" }
    }
  },
  {
    $group: {
      _id: "$_id.artist",
      tracks_count: { $sum: 1 },
      min_popularity: { $min: "$popularity" },
      avg_popularity: { $avg: "$popularity" }
    }
  },
  { $match: { tracks_count: { $gte: 3 }, min_popularity: { $gte: 60 } } },
  { $sort: { avg_popularity: -1, tracks_count: -1, _id: 1 } },
  { $limit: 20 },
  {
    $project: {
      _id: 0,
      artist: "$_id",
      tracks_count: "$tracks_count",
      min_popularity: { $round: ["$min_popularity", 1] },
      avg_popularity: { $round: ["$avg_popularity", 1] }
    }
  }
]).forEach(printjson);


// ======================================================================
// Завдання 3. Нетипові треки
// tempo > avg(tempo жанру) + 2 * stdDevPop(tempo жанру)
// ======================================================================
print("\n=== Завдання 3. Нетипові треки ===");

const outliers = db.tracks.aggregate([
  // рахуємо статистику жанру і "приклеюємо" її до кожного треку
  {
    $setWindowFields: {
      partitionBy: "$track_genre",
      output: {
        genre_avg: { $avg: "$audio_features.tempo" },
        genre_std: { $stdDevPop: "$audio_features.tempo" }
      }
    }
  },
  {
    $addFields: {
      threshold: { $add: ["$genre_avg", { $multiply: [2, "$genre_std"] }] }
    }
  },
  { $match: { $expr: { $gt: ["$audio_features.tempo", "$threshold"] } } },
  { $sort: { "audio_features.tempo": -1 } },
  {
    $group: {
      _id: "$track_genre",
      avg_tempo: { $first: "$genre_avg" },
      outlier_threshold: { $first: "$threshold" },
      outlier_tracks: {
        $push: {
          _id: "$_id",
          track_name: "$track_name",
          popularity: "$popularity",
          artists: "$artists",
          audio_features: { tempo: "$audio_features.tempo" }
        }
      }
    }
  },
  {
    $project: {
      _id: 0,
      avg_tempo: { $round: ["$avg_tempo", 1] },
      genre: "$_id",
      outlier_threshold: { $round: ["$outlier_threshold", 1] },
      outliers_count: { $size: "$outlier_tracks" },
      outlier_tracks: 1
    }
  },
  { $sort: { genre: 1 } }
]).toArray();

const totalOutliers = outliers.reduce((s, g) => s + g.outliers_count, 0);
print("Жанрів із нетиповими треками: " + outliers.length +
      ", усього нетипових треків: " + totalOutliers);
print("Перші 3 жанри (по 3 треки на жанр для стислості):");
outliers.slice(0, 3).forEach(g => {
  printjson({ ...g, outlier_tracks: g.outlier_tracks.slice(0, 3) });
});
print("Жанри з найбільшою кількістю нетипових треків:");
outliers
  .slice()
  .sort((a, b) => b.outliers_count - a.outliers_count)
  .slice(0, 5)
  .forEach(g => print(`  ${g.genre}: ${g.outliers_count} (avg ${g.avg_tempo}, поріг ${g.outlier_threshold})`));


// ======================================================================
// Завдання 4. Треки для фонової роботи
// loudness < -10, speechiness < 0.1, instrumentalness > 0.5, explicit = false
// ======================================================================
print("\n=== Завдання 4. Треки для фонової роботи ===");

const workFilter = {
  "audio_features.loudness": { $lt: -10 },
  "audio_features.speechiness": { $lt: 0.1 },
  "audio_features.instrumentalness": { $gt: 0.5 },
  explicit: false
};

print("Документів: " + db.tracks.countDocuments(workFilter) +
      ", унікальних треків: " + countUnique(workFilter));
print("Топ-10 унікальних треків за популярністю (жанри дубліката зібрані в масив):");

db.tracks.aggregate([
  { $match: workFilter },
  {
    $group: {
      _id: "$track_id",
      track_name: { $first: "$track_name" },
      artists: { $first: "$artists" },
      popularity: { $max: "$popularity" },
      genres: { $addToSet: "$track_genre" },
      loudness: { $first: "$audio_features.loudness" },
      speechiness: { $first: "$audio_features.speechiness" },
      instrumentalness: { $first: "$audio_features.instrumentalness" }
    }
  },
  { $sort: { popularity: -1, track_name: 1 } },
  { $limit: 10 },
  { $project: { _id: 0 } }
]).forEach(printjson);
