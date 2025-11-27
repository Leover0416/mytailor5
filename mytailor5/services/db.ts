
import { Order } from '../types';

const DB_NAME = 'LiuTailorShopDB';
const STORE_NAME = 'orders';
const DB_VERSION = 1;

// Helper to open DB
const openDB = (): Promise<IDBDatabase> => {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onerror = (event) => reject('Database error: ' + (event.target as any).error);
    request.onsuccess = (event) => resolve((event.target as IDBOpenDBRequest).result);
    request.onupgradeneeded = (event) => {
      const db = (event.target as IDBOpenDBRequest).result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        store.createIndex('createdAt', 'createdAt', { unique: false });
      }
    };
  });
};

export const saveOrder = async (order: Order): Promise<void> => {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction([STORE_NAME], 'readwrite');
    const store = transaction.objectStore(STORE_NAME);
    const request = store.put(order);
    request.onsuccess = () => resolve();
    request.onerror = () => reject('Error saving order');
  });
};

// 专门用于更新状态的方法
export const updateOrder = async (order: Order): Promise<void> => {
    return saveOrder(order);
};

export const getOrders = async (): Promise<Order[]> => {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction([STORE_NAME], 'readonly');
    const store = transaction.objectStore(STORE_NAME);
    const index = store.index('createdAt');
    const request = index.getAll();
    request.onsuccess = () => {
      const results = request.result as any[];
      // Migration logic: convert legacy imageBase64 to images array
      const orders: Order[] = results.map(o => ({
          ...o,
          images: o.images || (o.imageBase64 ? [o.imageBase64] : [])
      }));
      resolve(orders.sort((a, b) => b.createdAt - a.createdAt));
    };
    request.onerror = () => reject('Error fetching orders');
  });
};

export const deleteOrder = async (id: string): Promise<void> => {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction([STORE_NAME], 'readwrite');
    const store = transaction.objectStore(STORE_NAME);
    const request = store.delete(id);
    request.onsuccess = () => resolve();
    request.onerror = () => reject();
  });
};

export const compressImage = (file: File): Promise<string> => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.readAsDataURL(file);
    reader.onload = (event) => {
      const img = new Image();
      img.src = event.target?.result as string;
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const MAX_WIDTH = 1200; 
        const scaleSize = MAX_WIDTH / img.width;
        canvas.width = MAX_WIDTH;
        canvas.height = img.height * scaleSize;

        const ctx = canvas.getContext('2d');
        if (ctx) {
           ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
           resolve(canvas.toDataURL('image/jpeg', 0.8));
        } else {
           reject('Canvas context failed');
        }
      };
      img.onerror = (err) => reject(err);
    };
    reader.onerror = (err) => reject(err);
  });
};

// --- Long Image Watermark Generation ---

function getLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
    const words = text.split('');
    const lines = [];
    let currentLine = words[0];

    for (let i = 1; i < words.length; i++) {
        const word = words[i];
        const width = ctx.measureText(currentLine + word).width;
        if (width < maxWidth) {
            currentLine += word;
        } else {
            lines.push(currentLine);
            currentLine = word;
        }
    }
    lines.push(currentLine);
    return lines;
}

const loadImage = (src: string): Promise<HTMLImageElement> => {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.crossOrigin = "anonymous";
        img.src = src;
        img.onload = () => resolve(img);
        img.onerror = (e) => reject(e);
    });
};

export const generateWatermarkedImage = async (order: Order): Promise<string> => {
    try {
        const images = await Promise.all(order.images.map(src => loadImage(src)));
        if (images.length === 0) throw new Error("No images");

        // Settings for the canvas
        const canvasWidth = images[0].width; // Use first image width as reference
        const padding = Math.max(28, Math.floor(canvasWidth / 22));
        const fontSize = padding;
        const lineHeight = fontSize * 1.5;

        // Calculate heights
        // We scale all images to match the width of the first image (or a fixed max width)
        const scaledHeights = images.map(img => (canvasWidth / img.width) * img.height);
        const totalImagesHeight = scaledHeights.reduce((a, b) => a + b, 0);

        // Prepare Text Box Logic (Virtual calculation first)
        const dummyCanvas = document.createElement('canvas');
        const dummyCtx = dummyCanvas.getContext('2d');
        if(!dummyCtx) throw new Error("Canvas error");
        dummyCtx.font = `bold ${fontSize}px "Microsoft YaHei", sans-serif`;
        
        const maxWidth = canvasWidth - (padding * 2);
        const notePrefix = "备注: ";
        const noteText = order.note || "无";
        const fullNote = notePrefix + noteText;
        const rawLines = fullNote.split('\n');
        let finalNoteLines: string[] = [];
        rawLines.forEach(line => {
             finalNoteLines = [...finalNoteLines, ...getLines(dummyCtx, line, maxWidth)];
        });

        const headerHeight = (lineHeight * 2) + (padding / 2);
        const separatorHeight = 20;
        const noteHeight = finalNoteLines.length * lineHeight;
        const textBoxHeight = padding + headerHeight + separatorHeight + noteHeight + padding;

        // Create actual canvas
        const canvas = document.createElement('canvas');
        canvas.width = canvasWidth;
        canvas.height = totalImagesHeight + textBoxHeight;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error("Canvas context error");

        // 1. Draw Background
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        // 2. Draw Images Vertically
        let currentY = 0;
        images.forEach((img, index) => {
            const h = scaledHeights[index];
            ctx.drawImage(img, 0, currentY, canvasWidth, h);
            currentY += h;
            
            // Optional: Draw a thin divider line between images if it's not the last one
            if (index < images.length - 1) {
                ctx.fillStyle = "#f3f4f6";
                ctx.fillRect(0, currentY - 2, canvasWidth, 2);
            }
        });

        // 3. Draw Info Box at the bottom
        const boxY = totalImagesHeight;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, boxY, canvas.width, textBoxHeight);

        // Status bar color
        ctx.fillStyle = order.status === 'completed' ? '#22c55e' : '#ea580c';
        ctx.fillRect(0, boxY, canvas.width, 8);

        let textY = boxY + padding + fontSize;

        // Header info
        ctx.font = `bold ${fontSize}px "Microsoft YaHei", sans-serif`;
        ctx.fillStyle = '#1f2937'; 
        ctx.fillText(`顾客: ${order.customerName || '未填写'}`, padding, textY);
        
        ctx.fillStyle = '#dc2626';
        const priceLine = `价格: ¥${order.price}`;
        const priceWidth = ctx.measureText(priceLine).width;
        ctx.fillText(priceLine, canvas.width - padding - priceWidth, textY);
        
        textY += lineHeight;

        const sourceText = order.source === 'offline' ? '线下实体' : '线上闲鱼';
        const dateLine = `时间: ${new Date(order.createdAt).toLocaleDateString('zh-CN')} (${sourceText})`;
        ctx.fillStyle = '#6b7280'; 
        ctx.fillText(dateLine, padding, textY);
        
        textY += (padding / 2); 

        // Separator
        ctx.beginPath();
        ctx.moveTo(padding, textY + (separatorHeight/2));
        ctx.lineTo(canvas.width - padding, textY + (separatorHeight/2));
        ctx.strokeStyle = '#e5e7eb';
        ctx.lineWidth = 2;
        ctx.stroke();
        
        textY += separatorHeight + (fontSize / 2);

        // Note Body
        ctx.font = `normal ${fontSize}px "Microsoft YaHei", sans-serif`;
        ctx.fillStyle = '#374151'; 

        finalNoteLines.forEach(line => {
            ctx.fillText(line, padding, textY);
            textY += lineHeight;
        });

        return canvas.toDataURL('image/jpeg', 0.85);
    } catch (e) {
        console.error(e);
        throw e;
    }
};

export const exportToCSV = async (): Promise<string> => {
  const orders = await getOrders();
  let csvContent = "\uFEFF"; 
  csvContent += "顾客姓名/单号,来源,状态,标签,价格(元),日期,具体时间,发货时间,图片数量,衣物备注,系统ID\n";

  orders.forEach(order => {
    const d = new Date(order.createdAt);
    const dateStr = d.toLocaleDateString('zh-CN');
    const timeStr = d.toLocaleTimeString('zh-CN');
    const statusStr = order.status === 'completed' ? '已发货' : '待处理';
    const sourceStr = order.source === 'offline' ? '线下' : '线上';
    const completedStr = order.completedAt ? new Date(order.completedAt).toLocaleDateString('zh-CN') : '-';
    const imgCount = order.images ? order.images.length : ((order as any).imageBase64 ? 1 : 0);
    const tagsStr = order.tags ? order.tags.join(';') : '';
    
    const safeNote = `"${(order.note || '').replace(/"/g, '""')}"`;
    const safeName = `"${(order.customerName || '').replace(/"/g, '""')}"`;
    const safeTags = `"${tagsStr.replace(/"/g, '""')}"`;
    
    const row = `${safeName},${sourceStr},${statusStr},${safeTags},${order.price},${dateStr},${timeStr},${completedStr},${imgCount}张,${safeNote},${order.id}`;
    csvContent += row + "\n";
  });

  return csvContent;
};

export const exportData = async (): Promise<string> => {
  const orders = await getOrders();
  const data = JSON.stringify(orders);
  return data;
};

export const importData = async (jsonString: string): Promise<number> => {
  try {
    const orders: any[] = JSON.parse(jsonString);
    if (!Array.isArray(orders)) throw new Error("Invalid format");
    
    const db = await openDB();
    const transaction = db.transaction([STORE_NAME], 'readwrite');
    const store = transaction.objectStore(STORE_NAME);
    
    let count = 0;
    for (const raw of orders) {
      // Compatibility migration during import
      const order: Order = {
          ...raw,
          images: raw.images || (raw.imageBase64 ? [raw.imageBase64] : [])
      };
      
      if (order.id && order.images.length > 0) {
        store.put(order);
        count++;
      }
    }
    
    return new Promise((resolve) => {
      transaction.oncomplete = () => resolve(count);
    });
  } catch (e) {
    console.error(e);
    throw new Error("Import failed");
  }
};
