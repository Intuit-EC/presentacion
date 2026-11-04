const { Pool } = require('/home/gismar/arg-academy-fe/backend/node_modules/pg');
const { jsPDF } = require('/home/gismar/arg-academy-fe/frontend/node_modules/jspdf');
require('/home/gismar/arg-academy-fe/backend/node_modules/dotenv').config({
  path: '/home/gismar/arg-academy-fe/backend/.env',
  quiet: true,
});

const output = '/home/gismar/presentacion/informe-evaluacion-aadish-nair.pdf';
const topic = (index) => {
  if (index <= 2) return 'Condicionales y operadores';
  if (index <= 5) return 'Bucles y control de flujo';
  if (index <= 8) return 'Booleanos y operadores logicos';
  if (index <= 13) return 'Condicionales, listas y tipos de datos';
  if (index <= 19) return 'Bucles, funciones y operadores';
  if (index <= 22) return 'Entrada, cadenas y listas';
  if (index <= 25) return 'Diccionarios y colecciones';
  if (index <= 27) return 'Funciones y comprensiones';
  return 'Excepciones y archivos';
};

function clean(value) {
  return String(value ?? '')
    .replace(/[áàäâ]/g, 'a').replace(/[éèëê]/g, 'e').replace(/[íìïî]/g, 'i')
    .replace(/[óòöô]/g, 'o').replace(/[úùüû]/g, 'u').replace(/ñ/g, 'n')
    .replace(/[ÁÀÄÂ]/g, 'A').replace(/[ÉÈËÊ]/g, 'E').replace(/[ÍÌÏÎ]/g, 'I')
    .replace(/[ÓÒÖÔ]/g, 'O').replace(/[ÚÙÜÛ]/g, 'U').replace(/Ñ/g, 'N');
}

function addWrapped(doc, text, x, y, width, size = 9, leading = 12) {
  doc.setFontSize(size);
  const lines = doc.splitTextToSize(clean(text), width);
  doc.text(lines, x, y);
  return y + lines.length * leading;
}

function ensureSpace(doc, y, needed = 30) {
  if (y + needed <= 275) return y;
  doc.addPage();
  doc.setTextColor(25, 44, 75);
  doc.setFontSize(9);
  doc.text('Informe de evaluacion - Aadish Nair', 20, 16);
  doc.setDrawColor(220, 226, 235);
  doc.line(20, 19, 190, 19);
  return 28;
}

function addField(doc, label, value, y) {
  y = ensureSpace(doc, y, 16);
  return addWrapped(doc, `${label}: ${value}`, 24, y, 162, 9, 11);
}

(async () => {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
  try {
    const evaluationResult = await pool.query(
      'select titulo, duracion_minutos, preguntas from evaluaciones_publicas where slug = $1 limit 1',
      ['python-fundamentos'],
    );
    const submissionResult = await pool.query(
      `select r.* from evaluaciones_publicas_respuestas r
       where r.evaluacion_id = (select id from evaluaciones_publicas where slug = $1)
       and lower(coalesce(r.nombre, '')) in ('aadish nair', 'adish nair')
       order by r.fecha_envio desc limit 1`,
      ['python-fundamentos'],
    );
    if (!evaluationResult.rows[0] || !submissionResult.rows[0]) throw new Error('No se encontro la evaluacion o la entrega.');
    const evaluation = evaluationResult.rows[0];
    const submission = submissionResult.rows[0];
    const questions = evaluation.preguntas;
    const answers = new Map(submission.respuestas.map((answer) => [answer.preguntaId, answer.opcionId]));
    const incorrect = questions.map((question, index) => {
      const selectedId = answers.get(question.id) ?? null;
      const correctId = question.respuestaCorrectaId;
      return { question, index, selectedId, correctId, correct: selectedId === correctId };
    }).filter((item) => !item.correct);
    const correctCount = questions.length - incorrect.length;
    const percentage = Math.round((correctCount / questions.length) * 100);
    const grade = Math.round((correctCount / questions.length) * 100) / 10;
    const minutes = Math.floor((submission.tiempo_empleado_segundos || 0) / 60);
    const seconds = (submission.tiempo_empleado_segundos || 0) % 60;

    const doc = new jsPDF({ unit: 'mm', format: 'a4' });
    doc.setFillColor(23, 58, 102);
    doc.rect(0, 0, 210, 43, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(22);
    doc.text('Informe de evaluacion', 20, 20);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(11);
    doc.text('Python: fundamentos de programacion', 20, 30);
    doc.setTextColor(25, 44, 75);
    let y = 56;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(16);
    doc.text('Estudiante: ' + clean(submission.nombre), 20, y);
    y += 9;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    doc.text('Correo: ' + clean(submission.email || 'No registrado'), 20, y);
    y += 13;
    doc.setFillColor(236, 244, 255);
    doc.roundedRect(20, y, 170, 31, 3, 3, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    doc.text(`Calificacion: ${grade.toFixed(1)} / 10`, 28, y + 11);
    doc.text(`Puntaje: ${correctCount} / ${questions.length} (${percentage}%)`, 28, y + 21);
    doc.setFont('helvetica', 'normal');
    doc.text(`Tiempo: ${minutes} min ${String(seconds).padStart(2, '0')} s de ${evaluation.duracion_minutos} min`, 112, y + 16);
    y += 43;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    doc.text('Resumen', 20, y);
    y += 8;
    doc.setFont('helvetica', 'normal');
    y = addWrapped(doc, `Aadish respondio correctamente ${correctCount} preguntas y tuvo ${incorrect.length} respuestas incorrectas. Este informe muestra cada error, la respuesta elegida, la respuesta correcta y una explicacion para reforzar el aprendizaje.`, 20, y, 170, 10, 13);
    y += 7;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    doc.text('Resultados por tema', 20, y);
    y += 7;
    const topicCounts = new Map();
    incorrect.forEach(({ index }) => topicCounts.set(topic(index), (topicCounts.get(topic) || 0) + 1));
    doc.setFont('helvetica', 'normal');
    for (const [name, count] of topicCounts) {
      y = ensureSpace(doc, y, 10);
      doc.text(`- ${name}: ${count} error${count === 1 ? '' : 'es'}`, 24, y);
      y += 6;
    }
    y += 4;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    y = ensureSpace(doc, y, 20);
    doc.text('Respuestas incorrectas y retroalimentacion', 20, y);
    y += 9;
    doc.setFont('helvetica', 'normal');
    for (const { question, index, selectedId, correctId } of incorrect) {
      const selected = question.opciones.find((option) => option.id === selectedId)?.texto || 'Sin responder';
      const correct = question.opciones.find((option) => option.id === correctId)?.texto || correctId;
      y = ensureSpace(doc, y, 40);
      doc.setFillColor(255, 243, 243);
      doc.roundedRect(20, y - 5, 170, 8, 2, 2, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10);
      doc.text(`Pregunta ${index + 1} - ${topic(index)}`, 24, y);
      y += 7;
      doc.setFont('helvetica', 'normal');
      y = addField(doc, 'Enunciado', question.enunciado, y);
      y += 1;
      y = addField(doc, 'Respuesta de Aadish', selected, y);
      y = addField(doc, 'Respuesta correcta', correct, y);
      y = addField(doc, 'Explicacion', question.explicacion || 'Repasar este concepto y volver a ejecutar el codigo paso a paso.', y);
      y += 7;
    }
    y = ensureSpace(doc, y, 30);
    doc.setFillColor(236, 250, 242);
    doc.roundedRect(20, y, 170, 25, 3, 3, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.text('Recomendacion de estudio', 28, y + 9);
    doc.setFont('helvetica', 'normal');
    addWrapped(doc, 'Practicar lectura de codigo, operadores, tipos de datos, listas, funciones, comprensiones, excepciones y manejo de archivos. Conviene resolver nuevamente las preguntas incorrectas explicando por que cada opcion es correcta o incorrecta.', 28, y + 17, 153, 9, 11);
    doc.setProperties({ title: `Informe de evaluacion - ${submission.nombre}`, subject: 'Resultados de evaluacion de Python' });
    doc.save(output);
    console.log(output);
    console.log(JSON.stringify({ estudiante: submission.nombre, nota: grade, puntaje: `${correctCount}/${questions.length}`, incorrectas: incorrect.length }));
  } finally {
    await pool.end();
  }
})().catch((error) => { console.error(error); process.exit(1); });
