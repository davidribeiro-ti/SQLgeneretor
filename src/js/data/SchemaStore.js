import { fresh } from '../utils.js';

const STORAGE_KEY = 'sqlgen.project.v1';

export class SchemaStore {
  constructor({ storage = window.localStorage, onPersistenceChange = () => {} } = {}) {
    this.storage = storage;
    this.onPersistenceChange = onPersistenceChange;
    this.data = this.load();
    this.listeners = [];
    this.undoStack = [];
    this.redoStack = [];
    this.lastSnapshot = JSON.stringify(this.data);
    this.baseline = this.loadBaseline();
  }

  load() {
    try {
      const d = JSON.parse(this.storage.getItem(STORAGE_KEY) || this.storage.getItem('schemaforge.project.v1'));
      if (d && Array.isArray(d.tables)) return d;
    } catch (e) {
      console.warn('Projeto salvo inválido', e);
    }
    return fresh();
  }

  loadBaseline() {
    try {
      return JSON.parse(this.storage.getItem('sqlgen.baseline.v1'));
    } catch {
      return null;
    }
  }

  subscribe(fn) {
    this.listeners.push(fn);
  }

  persist() {
    clearTimeout(this.timer);
    this.onPersistenceChange('Salvando…');
    this.timer = setTimeout(() => {
      try {
        this.storage.setItem(STORAGE_KEY, JSON.stringify(this.data));
        this.onPersistenceChange('Salvo neste dispositivo');
      } catch (error) {
        console.error('Falha ao salvar projeto', error);
        this.onPersistenceChange('Falha ao salvar. Exporte uma cópia de segurança.');
      }
    }, 180);
  }

  emit(record = true) {
    const snapshot = JSON.stringify(this.data);
    if (record && snapshot !== this.lastSnapshot) {
      this.undoStack.push(this.lastSnapshot);
      if (this.undoStack.length > 80) this.undoStack.shift();
      this.redoStack.length = 0;
      this.lastSnapshot = snapshot;
    } else if (!record) {
      this.lastSnapshot = snapshot;
    }
    this.listeners.forEach(fn => fn(this.data));
    this.persist();
  }

  /** Persist live edits without pushing a separate undo step per keystroke */
  saveLive() {
    this.listeners.forEach(fn => fn(this.data));
    this.persist();
  }

  /** Commit accumulated live edits as a single undo step */
  commitSnapshot() {
    const snapshot = JSON.stringify(this.data);
    if (snapshot !== this.lastSnapshot) {
      this.undoStack.push(this.lastSnapshot);
      if (this.undoStack.length > 80) this.undoStack.shift();
      this.redoStack.length = 0;
      this.lastSnapshot = snapshot;
      this.listeners.forEach(fn => fn(this.data));
    }
  }

  undo() {
    this.commitSnapshot();
    if (!this.undoStack.length) return false;
    this.redoStack.push(JSON.stringify(this.data));
    this.data = JSON.parse(this.undoStack.pop());
    this.emit(false);
    return true;
  }

  redo() {
    if (!this.redoStack.length) return false;
    this.undoStack.push(JSON.stringify(this.data));
    this.data = JSON.parse(this.redoStack.pop());
    this.emit(false);
    return true;
  }

  setBaseline(value) {
    this.baseline = value;
    try {
      this.storage.setItem('sqlgen.baseline.v1', JSON.stringify(value));
    } catch (error) {
      console.warn('Não foi possível persistir a referência SQL', error);
    }
  }

  table(id) {
    return this.data.tables.find(t => t.id === id);
  }
}
