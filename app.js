'use strict';

const COLUMNS = 12;
const ROWS = 10;
const DRAG_THRESHOLD = 5;
const STORAGE_KEY = 'zzz-auction-board-v1';
const SHAPES = [[1, 1], [2, 1], [1, 2], [2, 2], [3, 2], [2, 3], [3, 3], [4, 3], [3, 4]];
const RARITIES = { C: '绿色', B: '蓝色', A: '紫色', S: '黄色', Z: '红色' };
const ITEM_TYPES = {
  tactical: '战术装备', industrial: '工业物资', jewelry: '珠宝饰品',
  media: '音像文件', collectible: '收藏纪念', clothing: '日用服饰',
};
const CATALOG = globalThis.AUCTION_CATALOG ?? [];
const VALUE_FORMAT = new Intl.NumberFormat('zh-CN');
const DIRECTIONS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

const board = document.querySelector('#board');
const palette = document.querySelector('#palette');
const itemLayer = document.querySelector('#item-layer');
const preview = document.querySelector('#placement-preview');
const clearButton = document.querySelector('#clear-board');
const deleteButton = document.querySelector('#delete-item');
const clearDialog = document.querySelector('#clear-dialog');
const annotationTarget = document.querySelector('#annotation-target');
const presetModeButton = document.querySelector('#annotate-next-item');
const valuationLabel = document.querySelector('#valuation-label');
const valuationNote = document.querySelector('#valuation-note');
const valuationAmount = document.querySelector('#valuation-amount');
const pricePanel = document.querySelector('#price-panel');
const priceTarget = document.querySelector('#price-target');
const priceNote = document.querySelector('#price-note');
const priceOptions = document.querySelector('#price-options');
const clearPriceButton = document.querySelector('#clear-price');
const annotationControls = {
  rarity: { name: '稀有度', values: RARITIES, options: document.querySelector('#rarity-options'), clear: document.querySelector('#clear-rarity') },
  type: { name: '类型', values: ITEM_TYPES, options: document.querySelector('#type-options'), clear: document.querySelector('#clear-type') },
};
const cells = [];

let items = loadItems();
let selectedShape = null;
let selectedItem = null;
let annotationPresets = {};
let activeCell = 0;
let gesture = null;
let suppressClick = false;

function getPlacementError({ shape, column, row, id }, existingItems = items) {
  const [width, height] = SHAPES[shape];
  if (column < 0 || row < 0 || column + width > COLUMNS || row + height > ROWS) {
    return '轮廓超出棋盘边界。';
  }

  const overlaps = existingItems.some((item) => {
    if (item.id === id) return false;
    const [itemWidth, itemHeight] = SHAPES[item.shape];
    return column < item.column + itemWidth && column + width > item.column
      && row < item.row + itemHeight && row + height > item.row;
  });
  return overlaps ? '这里已有物品，轮廓不能重叠。' : '';
}

function loadItems() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (!Array.isArray(saved)) return [];
    return saved.reduce((valid, item) => {
      if (!item || !Number.isSafeInteger(item.id) || item.id < 1 || !Object.hasOwn(SHAPES, item.shape)
        || !Number.isInteger(item.shape) || !Number.isInteger(item.column) || !Number.isInteger(item.row)
        || valid.some(({ id }) => id === item.id) || getPlacementError(item, valid)) return valid;
      const rarity = validAnnotation(RARITIES, item.rarity);
      const type = validAnnotation(ITEM_TYPES, item.type);
      const placement = { ...item, rarity, type };
      const confirmedValue = isValidPrice(placement, item.confirmedValue) ? item.confirmedValue : undefined;
      return [...valid, { ...placement, confirmedValue }];
    }, []);
  } catch {
    return [];
  }
}

function validAnnotation(values, value) {
  return typeof value === 'string' && Object.hasOwn(values, value) ? value : undefined;
}

function saveItems() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
  } catch {
    // The board remains usable when the browser does not provide storage.
  }
}

function coordinate(column, row) {
  return `${String.fromCharCode(65 + column)}${row + 1}`;
}

function dimensions(shape) {
  return SHAPES[shape].join('×');
}

function addLabel(parent, label) {
  const element = document.createElement('span');
  element.textContent = label;
  parent.append(element);
  return element;
}

function buildPalette() {
  SHAPES.forEach(([width, height], index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'shape-button';
    button.dataset.shape = index;
    button.setAttribute('aria-label', `${width} 列 ${height} 行轮廓`);
    button.setAttribute('aria-pressed', 'false');

    const icon = document.createElement('span');
    icon.className = 'mini-grid';
    icon.setAttribute('aria-hidden', 'true');
    for (let position = 0; position < 16; position += 1) {
      const square = document.createElement('i');
      square.classList.toggle('filled', position % 4 < width && Math.floor(position / 4) < height);
      icon.append(square);
    }

    const title = document.createElement('span');
    title.className = 'shape-label';
    title.textContent = dimensions(index);
    button.append(icon, title);
    palette.append(button);
  });
}

function buildAnnotationOptions() {
  for (const [field, { values, options, clear }] of Object.entries(annotationControls)) {
    for (const [value, label] of Object.entries(values)) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `${field}-button`;
      button.dataset[field] = value;
      button.textContent = field === 'rarity' ? value : label;
      if (field === 'rarity') button.setAttribute('aria-label', `${value} 级，${label}`);
      options.append(button);
    }

    listenForChoice(options, (button) => setAnnotation(field, button.dataset[field]));
    clear.addEventListener('click', () => setAnnotation(field, undefined));
  }
}

function listenForChoice(options, choose) {
  function selectOption(event) {
    const button = event.target.closest('button');
    if (!button) return;
    if (event.type === 'pointerup') {
      if (event.pointerType !== 'touch' || !event.isPrimary
        || !button.contains(document.elementFromPoint(event.clientX, event.clientY))) return;
      suppressClick = true;
    }
    choose(button);
  }

  options.addEventListener('click', selectOption);
  options.addEventListener('pointerup', selectOption);
}

function buildBoard() {
  const columnLabels = document.querySelector('#column-labels');
  const rowLabels = document.querySelector('#row-labels');
  for (let column = 0; column < COLUMNS; column += 1) {
    addLabel(columnLabels, String.fromCharCode(65 + column));
  }
  for (let row = 0; row < ROWS; row += 1) {
    addLabel(rowLabels, String(row + 1).padStart(2, '0'));
    const boardRow = document.createElement('div');
    boardRow.className = 'board-row';
    boardRow.setAttribute('role', 'row');
    for (let column = 0; column < COLUMNS; column += 1) {
      const cell = document.createElement('div');
      cell.className = 'board-cell';
      cell.dataset.column = column;
      cell.dataset.row = row;
      cell.setAttribute('role', 'gridcell');
      cell.tabIndex = cells.length === activeCell ? 0 : -1;
      cells.push(cell);
      boardRow.append(cell);
    }
    board.insertBefore(boardRow, itemLayer);
  }
}

function itemAt(column, row) {
  return items.find((item) => {
    const [width, height] = SHAPES[item.shape];
    return column >= item.column && column < item.column + width
      && row >= item.row && row < item.row + height;
  });
}

function setBounds(element, { shape, column, row }) {
  const [width, height] = SHAPES[shape];
  element.style.setProperty('--left', `${column / COLUMNS * 100}%`);
  element.style.setProperty('--top', `${row / ROWS * 100}%`);
  element.style.setProperty('--width', `${width / COLUMNS * 100}%`);
  element.style.setProperty('--height', `${height / ROWS * 100}%`);
}

function renderBoard() {
  itemLayer.replaceChildren(...items.map((item) => {
    const tile = document.createElement('div');
    tile.className = 'board-item';
    tile.classList.toggle('is-selected', item.id === selectedItem);
    tile.classList.toggle('is-moving', gesture?.dragging === true && item.id === gesture.source.id);
    setBounds(tile, item);
    if (item.rarity) tile.dataset.rarity = item.rarity;
    addLabel(tile, item.rarity ?? dimensions(item.shape));
    if (item.type) {
      const type = ITEM_TYPES[item.type];
      tile.dataset.type = item.type;
      tile.classList.toggle('wide-type', SHAPES[item.shape][0] > 1);
      const typeLabel = document.createElement('span');
      typeLabel.className = 'tile-type';
      addLabel(typeLabel, type[0]).className = 'type-mark';
      addLabel(typeLabel, type).className = 'type-name';
      tile.append(typeLabel);
    }
    return tile;
  }));

  for (const cell of cells) {
    const column = Number(cell.dataset.column);
    const row = Number(cell.dataset.row);
    const item = itemAt(column, row);
    cell.toggleAttribute('data-occupied', Boolean(item));
    const rarity = item?.rarity ? `${item.rarity} 级` : '未标注稀有度';
    const type = ITEM_TYPES[item?.type];
    const value = item?.confirmedValue === undefined ? '' : `已确定价值 ${VALUE_FORMAT.format(item.confirmedValue)}`;
    const description = item ? [`${dimensions(item.shape)} 物品`, rarity, type, value].filter(Boolean).join('，') : '空格';
    if (type || value) cell.title = [type, value].filter(Boolean).join(' · ');
    else cell.removeAttribute('title');
    cell.setAttribute('aria-label', `${coordinate(column, row)}，${description}`);
    cell.setAttribute('aria-selected', String(Boolean(item && item.id === selectedItem)));
  }
}

function renderAnnotations(item) {
  const annotations = item ?? annotationPresets;
  annotationTarget.textContent = item
    ? `已选 ${coordinate(item.column, item.row)} 的 ${dimensions(item.shape)} 物品。`
    : '预选会应用到每件新放入的物品。';
  presetModeButton.hidden = !item;
  for (const [field, { options, clear }] of Object.entries(annotationControls)) {
    for (const button of options.children) {
      button.setAttribute('aria-pressed', String(button.dataset[field] === annotations[field]));
    }
    clear.disabled = annotations[field] === undefined;
  }
}

function candidatePrices({ shape, rarity, type }) {
  const [width, height] = SHAPES[shape];
  return CATALOG.filter((entry) => entry.width === width && entry.height === height
    && (!rarity || entry.rarity === rarity) && (!type || entry.type === type))
    .map((entry) => entry.value);
}

function isValidPrice(item, value) {
  return Number.isSafeInteger(value) && value >= 0 && (CATALOG.length === 0 || candidatePrices(item).includes(value));
}

function estimateItem(item) {
  if (item.confirmedValue !== undefined) {
    return { minimum: item.confirmedValue, maximum: item.confirmedValue };
  }
  const candidates = candidatePrices(item);
  return candidates.length ? { minimum: Math.min(...candidates), maximum: Math.max(...candidates) } : null;
}

function renderCandidatePrices(item) {
  pricePanel.hidden = !item;
  if (!item) return;

  const candidates = [...new Set(candidatePrices(item))].sort((lower, higher) => lower - higher);
  const confirmed = item.confirmedValue !== undefined;
  priceTarget.textContent = `${coordinate(item.column, item.row)} · ${dimensions(item.shape)}`;
  clearPriceButton.hidden = !confirmed;
  if (confirmed) priceNote.textContent = `已确定 ${VALUE_FORMAT.format(item.confirmedValue)}。`;
  else if (candidates.length) priceNote.textContent = `${candidates.length} 个可能价格，点击一个确定。`;
  else priceNote.textContent = '当前线索下暂无匹配价格。';

  const focused = priceOptions.contains(document.activeElement) ? document.activeElement.dataset.value : undefined;
  const scrollTop = priceOptions.scrollTop;
  const buttons = candidates.map((value) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'price-option';
    button.dataset.value = value;
    button.textContent = VALUE_FORMAT.format(value);
    button.setAttribute('aria-pressed', String(value === item.confirmedValue));
    return button;
  });
  priceOptions.replaceChildren(...buttons);
  priceOptions.scrollTop = scrollTop;
  buttons.find((button) => button.dataset.value === focused)?.focus({ preventScroll: true });
}

function formatValueRange(minimum, maximum) {
  const lower = VALUE_FORMAT.format(minimum);
  return minimum === maximum ? lower : `${lower}–${VALUE_FORMAT.format(maximum)}`;
}

function renderValuation() {
  let minimum = 0;
  let maximum = 0;
  let matched = 0;
  for (const item of items) {
    const estimate = estimateItem(item);
    if (!estimate) continue;
    minimum += estimate.minimum;
    maximum += estimate.maximum;
    matched += 1;
  }

  const unmatched = items.length - matched;
  const partial = unmatched > 0 && matched > 0;
  valuationLabel.textContent = partial ? '已匹配物品价值区间' : '总价值区间';
  valuationAmount.textContent = unmatched > 0 && matched === 0 ? '—' : formatValueRange(minimum, maximum);
  if (CATALOG.length === 0) valuationNote.textContent = '图鉴数据未加载。';
  else if (items.length === 0) valuationNote.textContent = '摆放物品后按当前图鉴估算。';
  else if (unmatched > 0) valuationNote.textContent = `${unmatched} 件暂无图鉴匹配。`;
  else valuationNote.textContent = `按当前图鉴估算 · ${matched} 件物品`;
}

function render() {
  for (const button of palette.children) {
    button.setAttribute('aria-pressed', String(Number(button.dataset.shape) === selectedShape));
  }
  board.classList.toggle('is-placing', selectedShape !== null);
  const item = items.find(({ id }) => id === selectedItem);
  renderBoard();
  renderAnnotations(item);
  renderValuation();
  renderCandidatePrices(item);
  const occupied = items.reduce((total, { shape }) => total + SHAPES[shape][0] * SHAPES[shape][1], 0);
  document.querySelector('#item-count').textContent = items.length;
  document.querySelector('#occupied-count').textContent = occupied;
  document.querySelector('#occupancy').value = occupied;
  clearButton.disabled = items.length === 0;
  deleteButton.hidden = selectedItem === null;
}

function setStatus(message, tone = '') {
  document.querySelector('#status-text').textContent = message;
  document.querySelector('#board-status').dataset.tone = tone;
}

function saveSelectedItem(item) {
  items = items.map((entry) => entry.id === item.id ? item : entry);
  saveItems();
  render();
}

function setConfirmedPrice(value) {
  const item = items.find(({ id }) => id === selectedItem);
  if (!item || (value !== undefined && !isValidPrice(item, value))) return;
  saveSelectedItem({ ...item, confirmedValue: value });
  setStatus(value === undefined ? '已取消确定价格。' : `已确定物品价值为 ${VALUE_FORMAT.format(value)}。`);
}

function setAnnotation(field, value) {
  const { name } = annotationControls[field];
  const label = field === 'rarity' ? `${value} 级` : ITEM_TYPES[value];
  if (selectedItem === null) {
    annotationPresets = { ...annotationPresets, [field]: value };
    renderAnnotations();
    setStatus(value ? `之后放入的物品将标为${label}。` : `已清除预选${name}。`);
    return;
  }

  const item = items.find(({ id }) => id === selectedItem);
  const updated = { ...item, [field]: value };
  const priceChanged = updated.confirmedValue !== undefined && !isValidPrice(updated, updated.confirmedValue);
  if (priceChanged) updated.confirmedValue = undefined;
  saveSelectedItem(updated);
  const status = value ? `已将选中物品标为${label}。` : `已清除选中物品的${name}。`;
  setStatus(priceChanged ? `${status}已取消与新线索冲突的确定价格。` : status);
}

function showPreview(candidate) {
  preview.hidden = !candidate;
  if (!candidate) return;
  setBounds(preview, candidate);
  preview.classList.toggle('is-invalid', Boolean(getPlacementError(candidate)));
}

function commitPlacement(candidate) {
  const error = getPlacementError(candidate);
  if (error) {
    setStatus(error, 'error');
    return;
  }

  const { shape, column, row, id } = candidate;
  const annotations = id ? items.find((entry) => entry.id === id) : annotationPresets;
  const item = { ...annotations, shape, column, row, id: id ?? Math.max(0, ...items.map((entry) => entry.id)) + 1 };
  items = id ? items.map((entry) => entry.id === id ? item : entry) : [...items, item];
  selectedItem = id ?? null;
  selectedShape = null;
  saveItems();
  showPreview(null);
  render();
  focusCell(column, row);
  const action = id ? '已移动' : '已放置';
  const { rarity, type } = item;
  const description = [rarity && `${rarity} 级`, ITEM_TYPES[type], dimensions(shape)].filter(Boolean).join(' ');
  setStatus(`${action} ${description} 物品至 ${coordinate(column, row)}。`);
}

function selectShape(shape) {
  selectedShape = selectedShape === shape ? null : shape;
  selectedItem = null;
  showPreview(null);
  render();
  setStatus(selectedShape === null ? '请选择要摆放的轮廓。' : `已选 ${dimensions(shape)} 轮廓，点击物品的左上角格放置。`);
}

function activateCell(column, row) {
  if (selectedShape !== null) {
    commitPlacement({ shape: selectedShape, column, row });
    return;
  }

  const item = itemAt(column, row);
  selectedItem = item?.id ?? null;
  render();
  setStatus(item ? `已选中 ${dimensions(item.shape)} 物品，可标注稀有度和类型。` : '请选择要摆放的轮廓。');
}

function removeSelectedItem() {
  if (selectedItem === null) return;
  const restoreFocus = document.activeElement === deleteButton;
  items = items.filter((item) => item.id !== selectedItem);
  selectedItem = null;
  saveItems();
  render();
  if (restoreFocus) cells[activeCell].focus({ preventScroll: true });
  setStatus('已移除物品。');
}

function cellFromPointer(event) {
  const bounds = board.getBoundingClientRect();
  if (event.clientX < bounds.left || event.clientX >= bounds.right
    || event.clientY < bounds.top || event.clientY >= bounds.bottom) return null;
  return {
    column: Math.floor((event.clientX - bounds.left) / bounds.width * COLUMNS),
    row: Math.floor((event.clientY - bounds.top) / bounds.height * ROWS),
  };
}

function candidateFromPointer(event, currentGesture) {
  const cell = cellFromPointer(event);
  if (!cell) return null;
  const { id, shape, offsetColumn, offsetRow } = currentGesture.source;
  return { id, shape, column: cell.column - offsetColumn, row: cell.row - offsetRow };
}

function startGesture(event) {
  if (!event.isPrimary || event.button !== 0 || gesture) return;
  suppressClick = false;
  const button = event.target.closest('.shape-button');
  const cell = event.target.closest('.board-cell[data-occupied]');
  let source;
  if (button) {
    source = { shape: Number(button.dataset.shape), offsetColumn: 0, offsetRow: 0 };
  } else if (cell && selectedShape === null) {
    const column = Number(cell.dataset.column);
    const row = Number(cell.dataset.row);
    const item = itemAt(column, row);
    source = { id: item.id, shape: item.shape, offsetColumn: column - item.column, offsetRow: row - item.row };
  }
  if (!source) return;
  gesture = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, source, handle: button ?? cell, dragging: false };
}

function updatePointer(event) {
  if (!event.isPrimary) return;
  if (!gesture) {
    const cell = selectedShape !== null && cellFromPointer(event);
    showPreview(cell ? { ...cell, shape: selectedShape } : null);
    return;
  }
  if (event.pointerId !== gesture.pointerId) return;
  if (!gesture.dragging) {
    const distance = Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y);
    if (distance < DRAG_THRESHOLD) return;
    gesture = { ...gesture, dragging: true };
    gesture.handle.setPointerCapture(event.pointerId);
    document.body.classList.add('is-dragging');
    renderBoard();
  }
  showPreview(candidateFromPointer(event, gesture));
}

function finishGesture(event) {
  if (!gesture || (event && event.pointerId !== gesture.pointerId)) return;
  const finished = gesture;
  gesture = null;
  if (!finished.dragging) {
    if (event?.type === 'pointerup' && event.pointerType === 'touch') {
      const target = document.elementFromPoint(event.clientX, event.clientY);
      if (finished.handle.contains(target)) {
        suppressClick = true;
        if (finished.source.id === undefined) selectShape(finished.source.shape);
        else selectBoardCell(finished.handle);
      }
    }
    return;
  }

  suppressClick = true;
  if (finished.handle.hasPointerCapture(finished.pointerId)) finished.handle.releasePointerCapture(finished.pointerId);
  document.body.classList.remove('is-dragging');
  showPreview(null);
  renderBoard();
  if (event?.type !== 'pointerup') return;
  const candidate = candidateFromPointer(event, finished);
  if (candidate) commitPlacement(candidate);
  else setStatus('请将物品放在棋盘内。', 'error');
}

function focusCell(column, row) {
  cells[activeCell].tabIndex = -1;
  activeCell = row * COLUMNS + column;
  cells[activeCell].tabIndex = 0;
  cells[activeCell].focus({ preventScroll: true });
}

function selectBoardCell(cell) {
  const column = Number(cell.dataset.column);
  const row = Number(cell.dataset.row);
  focusCell(column, row);
  activateCell(column, row);
  if (selectedShape === null) showPreview(null);
}

palette.addEventListener('click', (event) => {
  const button = event.target.closest('.shape-button');
  if (button) selectShape(Number(button.dataset.shape));
});

board.addEventListener('click', (event) => {
  const cell = event.target.closest('.board-cell');
  if (cell) selectBoardCell(cell);
});

board.addEventListener('keydown', (event) => {
  const column = Number(event.target.dataset.column);
  const row = Number(event.target.dataset.row);
  const offset = DIRECTIONS[event.key];
  if (Array.isArray(offset)) {
    event.preventDefault();
    focusCell(Math.max(0, Math.min(COLUMNS - 1, column + offset[0])), Math.max(0, Math.min(ROWS - 1, row + offset[1])));
  } else if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    activateCell(column, row);
  }
});

board.addEventListener('focusin', (event) => {
  if (selectedShape === null) return;
  showPreview({ shape: selectedShape, column: Number(event.target.dataset.column), row: Number(event.target.dataset.row) });
});

board.addEventListener('focusout', () => showPreview(null));
document.addEventListener('pointerdown', startGesture);
document.addEventListener('pointermove', updatePointer);
document.addEventListener('pointerup', finishGesture);
document.addEventListener('pointercancel', finishGesture);
window.addEventListener('blur', () => finishGesture());
document.addEventListener('click', (event) => {
  if (!suppressClick || event.detail === 0) return;
  suppressClick = false;
  event.stopPropagation();
  event.preventDefault();
}, true);

document.addEventListener('keydown', (event) => {
  if (clearDialog.open) return;
  if (event.key === 'Delete' && !gesture?.dragging) removeSelectedItem();
  if (event.key !== 'Escape') return;
  if (gesture) finishGesture();
  if (selectedShape === null && selectedItem === null) return;
  selectedShape = null;
  selectedItem = null;
  showPreview(null);
  render();
  setStatus('请选择要摆放的轮廓。');
});

deleteButton.addEventListener('click', removeSelectedItem);
listenForChoice(presetModeButton, () => {
  selectedItem = null;
  render();
  annotationControls.rarity.options.firstElementChild.focus({ preventScroll: true });
  setStatus('预选会应用到每件新放入的物品。');
});
listenForChoice(priceOptions, (button) => setConfirmedPrice(Number(button.dataset.value)));
clearPriceButton.addEventListener('click', () => setConfirmedPrice(undefined));
clearButton.addEventListener('click', () => {
  clearDialog.returnValue = '';
  clearDialog.showModal();
});
clearDialog.addEventListener('close', () => {
  if (clearDialog.returnValue !== 'clear') return;
  items = [];
  selectedItem = null;
  selectedShape = null;
  annotationPresets = {};
  saveItems();
  showPreview(null);
  render();
  focusCell(0, 0);
  setStatus('棋盘已清空。');
});

buildPalette();
buildAnnotationOptions();
buildBoard();
render();
