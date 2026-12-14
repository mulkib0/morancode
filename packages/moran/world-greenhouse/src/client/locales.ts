/** 식물 온실 문구. ko는 채택한 마을 프리뷰의 문구와 설계서 02의 요청 초안이다. */

/** Dictionary namespace owned by this plugin. */
export const NS = 'moran-world-greenhouse'

/** English baseline; every other locale mirrors its keys. */
export const en = {
  'building': 'Plant Greenhouse',
  'place': 'Make a photosynthesis worksheet',
  'say.enter': 'Do water plants make more bubbles in brighter light? Let\'s prepare an experiment worksheet.',
  'cta.write': 'Write a request',
  'chip': 'Photosynthesis worksheet example',
  'draft': 'Make a worksheet for 5th graders comparing how many bubbles a water plant gives off at different light strengths. Include spaces for a prediction, the number of bubbles seen in one minute, and an explanation of the results. Save it as a Markdown (.md) file in the work folder.',
}

/** Keys of this plugin's dictionaries. */
export type GreenhouseKey = keyof typeof en

/** Korean. */
export const ko: Record<GreenhouseKey, string> = {
  'building': '식물 온실',
  'place': '광합성 활동지 만들기',
  'say.enter': '빛을 달리하면 수초가 만드는 기포 수도 달라질까요? 실험 활동지를 준비해 봐요.',
  'cta.write': '요청 쓰기',
  'chip': '광합성 활동지 예시',
  'draft': '초등학교 5학년이 빛의 세기에 따라 수초에서 생기는 기포 수를 비교할 수 있는 활동지를 만들어 줘. 예상, 1분간 관찰한 기포 수, 결과를 설명하는 칸을 넣어 줘. 완성한 활동지는 작업 폴더에 Markdown 파일(.md)로 저장해 줘.',
}
/** Simplified Chinese. */
export const zh: Record<GreenhouseKey, string> = {
  'building': '植物温室',
  'place': '制作光合作用学习单',
  'say.enter': '换一换光照，水草冒出的气泡数会不会也不一样？来准备一份实验学习单吧。',
  'cta.write': '写请求',
  'chip': '光合作用学习单示例',
  'draft': '请为小学五年级学生制作一份学习单，比较不同光照强度下水草产生的气泡数。请留出预测、1 分钟内观察到的气泡数和解释结果的栏目。完成后保存为工作文件夹中的 Markdown 文件（.md）。',
}
/** Japanese. */
export const ja: Record<GreenhouseKey, string> = {
  'building': '植物の温室',
  'place': '光合成のワークシートを作る',
  'say.enter': '光を変えると、水草が出す泡の数も変わるでしょうか？実験ワークシートを用意しましょう。',
  'cta.write': '依頼を書く',
  'chip': '光合成ワークシートの例',
  'draft': '小学5年生が光の強さによって水草から出る泡の数を比べられるワークシートを作って。予想、1分間に観察した泡の数、結果を説明する欄を入れて。できたワークシートは作業フォルダーに Markdown ファイル（.md）で保存して。',
}
/** Spanish. */
export const es: Record<GreenhouseKey, string> = {
  'building': 'Invernadero',
  'place': 'Crear una ficha sobre la fotosíntesis',
  'say.enter': '¿Una planta acuática suelta más burbujas con más luz? Preparemos una ficha de experimento.',
  'cta.write': 'Escribir petición',
  'chip': 'Ejemplo de ficha de fotosíntesis',
  'draft': 'Crea una ficha para 5.º de primaria que compare cuántas burbujas suelta una planta acuática con distintas intensidades de luz. Incluye espacios para la predicción, las burbujas observadas en un minuto y la explicación de los resultados. Guárdala como archivo Markdown (.md) en la carpeta de trabajo.',
}
/** French. */
export const fr: Record<GreenhouseKey, string> = {
  'building': 'Serre',
  'place': 'Créer une fiche sur la photosynthèse',
  'say.enter': 'Une plante aquatique fait-elle plus de bulles quand la lumière change ? Préparons une fiche d\'expérience.',
  'cta.write': 'Écrire la demande',
  'chip': 'Exemple de fiche photosynthèse',
  'draft': 'Crée une fiche pour des élèves de CM2 qui compare le nombre de bulles produites par une plante aquatique selon l\'intensité de la lumière. Prévois des cases pour la prédiction, le nombre de bulles observées en une minute et l\'explication des résultats. Enregistre-la en fichier Markdown (.md) dans le dossier de travail.',
}
/** German. */
export const de: Record<GreenhouseKey, string> = {
  'building': 'Gewächshaus',
  'place': 'Arbeitsblatt zur Fotosynthese erstellen',
  'say.enter': 'Macht eine Wasserpflanze bei anderem Licht mehr Bläschen? Bereiten wir ein Versuchsarbeitsblatt vor.',
  'cta.write': 'Anfrage schreiben',
  'chip': 'Beispiel: Arbeitsblatt Fotosynthese',
  'draft': 'Erstelle ein Arbeitsblatt für die 5. Klasse, mit dem man vergleicht, wie viele Bläschen eine Wasserpflanze bei unterschiedlicher Lichtstärke bildet. Füge Felder für die Vermutung, die in einer Minute gezählten Bläschen und die Erklärung der Ergebnisse ein. Speichere es als Markdown-Datei (.md) im Arbeitsordner.',
}
/** Russian. */
export const ru: Record<GreenhouseKey, string> = {
  'building': 'Теплица',
  'place': 'Сделать рабочий лист о фотосинтезе',
  'say.enter': 'Изменится ли число пузырьков у водного растения, если поменять свет? Подготовим рабочий лист для опыта.',
  'cta.write': 'Написать запрос',
  'chip': 'Пример рабочего листа о фотосинтезе',
  'draft': 'Сделай рабочий лист для 5 класса, чтобы сравнить, сколько пузырьков выделяет водное растение при разной силе света. Добавь поля для предположения, числа пузырьков за 1 минуту и объяснения результатов. Сохрани его в рабочей папке как файл Markdown (.md).',
}
/** Portuguese. */
export const pt: Record<GreenhouseKey, string> = {
  'building': 'Estufa',
  'place': 'Criar uma ficha sobre fotossíntese',
  'say.enter': 'Uma planta aquática solta mais bolhas com luz diferente? Vamos preparar uma ficha de experimento.',
  'cta.write': 'Escrever pedido',
  'chip': 'Exemplo de ficha de fotossíntese',
  'draft': 'Crie uma ficha para o 5º ano comparando quantas bolhas uma planta aquática solta com diferentes intensidades de luz. Inclua espaços para a previsão, as bolhas observadas em um minuto e a explicação dos resultados. Salve-a como arquivo Markdown (.md) na pasta de trabalho.',
}
