import {
  ArcElement,
  BarController,
  BarElement,
  CategoryScale,
  Chart as ChartJS,
  DoughnutController,
  Legend,
  LinearScale,
  LineController,
  LineElement,
  PointElement,
} from 'chart.js';
import { jsPDF } from 'jspdf';
import type { ReportsData, SalesAiInsights } from '../types';

ChartJS.register(
  BarController,
  LineController,
  DoughnutController,
  CategoryScale,
  LinearScale,
  BarElement,
  PointElement,
  LineElement,
  ArcElement,
  Legend
);

export interface AiSummaryPdfInput {
  restaurantName: string;
  periodLabel: string;
  range: string;
  questionAsked?: string;
  report: ReportsData;
  insights: SalesAiInsights;
}

const COLORS = {
  obsidian: [11, 18, 32] as const,
  slate950: [2, 6, 23] as const,
  slate800: [30, 41, 59] as const,
  slate600: [71, 85, 105] as const,
  slate400: [148, 163, 184] as const,
  slate200: [226, 232, 240] as const,
  slate100: [241, 245, 249] as const,
  slate50: [248, 250, 252] as const,
  ember: [200, 75, 10] as const,
  emberLight: [255, 247, 237] as const,
  emberBorder: [253, 186, 116] as const,
  emerald: [5, 150, 105] as const,
  emeraldBg: [236, 253, 245] as const,
  emeraldBorder: [167, 243, 208] as const,
  amber: [217, 119, 6] as const,
  amberBg: [255, 251, 235] as const,
  amberBorder: [253, 230, 138] as const,
  sky: [2, 132, 199] as const,
  skyBg: [240, 249, 255] as const,
  skyBorder: [186, 230, 253] as const,
  white: [255, 255, 255] as const,
};

function fmtRs(value: number): string {
  const num = Number(value || 0);
  return `Rs. ${num.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function fmtRsWhole(value: number): string {
  const num = Math.round(Number(value || 0));
  return `Rs. ${num.toLocaleString('en-IN')}`;
}

function sanitizePdfText(text: string): string {
  return String(text || '')
    .replace(/₹/g, 'Rs. ')
    .replace(/[–—]/g, '-')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/•/g, '-')
    .replace(/[^\x20-\x7E\n]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function renderOffscreenChart(
  width: number,
  height: number,
  buildConfig: () => ConstructorParameters<typeof ChartJS>[1]
): string | null {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const whiteBgPlugin = {
    id: 'pdfWhiteBg',
    beforeDraw(chart: ChartJS) {
      const c = chart.ctx;
      c.save();
      c.fillStyle = '#FFFFFF';
      c.fillRect(0, 0, chart.width, chart.height);
      c.restore();
    },
  };

  const config = buildConfig();
  const chart = new ChartJS(ctx, {
    ...config,
    options: {
      ...(config.options || {}),
      responsive: false,
      animation: false,
      devicePixelRatio: 1,
    },
    plugins: [whiteBgPlugin, ...(config.plugins || [])],
  });

  const dataUrl = canvas.toDataURL('image/png', 1.0);
  chart.destroy();
  return dataUrl;
}

function generateTrendAndForecastChart(
  report: ReportsData,
  insights: SalesAiInsights
): string | null {
  const actualLabels = report.timeSeries.map((pt) => pt.date);
  const actualValues = report.timeSeries.map((pt) => pt.revenue);

  const forecastMid = Math.round(
    (insights.salesPrediction.projectedRevenueMin + insights.salesPrediction.projectedRevenueMax) / 2
  );

  const labels = [...actualLabels, `Forecast (${insights.salesPrediction.horizonLabel})`];
  const actualSeries = [...actualValues, null];
  const forecastSeries = [
    ...actualValues.map((_, idx) => (idx === actualValues.length - 1 ? actualValues[idx] : null)),
    forecastMid,
  ];

  return renderOffscreenChart(1120, 560, () => ({
    type: 'bar',
    data: {
      labels,
      datasets: [
        {
          type: 'line',
          label: 'AI Forecast Trend',
          data: forecastSeries,
          borderColor: '#C84B0A',
          borderDash: [10, 6],
          borderWidth: 3.5,
          pointRadius: 7,
          pointBackgroundColor: '#C84B0A',
          pointBorderColor: '#FFFFFF',
          pointBorderWidth: 2,
          tension: 0.25,
          order: 1,
        },
        {
          type: 'bar',
          label: 'Collected Paid Revenue (INR)',
          data: actualSeries,
          backgroundColor: actualValues.map((_, idx) =>
            idx === actualValues.length - 1 ? '#0B1220' : '#334155'
          ),
          borderRadius: 10,
          maxBarThickness: 56,
          order: 2,
        },
        {
          type: 'bar',
          label: 'AI Projected Midpoint (INR)',
          data: [...actualValues.map(() => null), forecastMid],
          backgroundColor: 'rgba(200, 75, 10, 0.85)',
          borderColor: '#C84B0A',
          borderWidth: 2,
          borderRadius: 10,
          maxBarThickness: 56,
          order: 2,
        },
      ],
    },
    options: {
      layout: { padding: { top: 20, right: 20, bottom: 10, left: 10 } },
      plugins: {
        legend: {
          display: true,
          position: 'bottom',
          labels: {
            color: '#334155',
            font: { size: 20, weight: 600 },
            boxWidth: 22,
            padding: 20,
            filter: (item) => item.text !== 'AI Forecast Trend',
          },
        },
      },
      scales: {
        x: {
          grid: { display: false },
          ticks: {
            color: '#334155',
            font: { size: 19, weight: 600 },
            maxRotation: 20,
          },
        },
        y: {
          beginAtZero: true,
          grid: { color: 'rgba(15, 23, 42, 0.08)' },
          border: { display: false },
          ticks: {
            color: '#475569',
            font: { size: 19 },
            callback: (val) => `Rs.${Number(val).toLocaleString('en-IN')}`,
          },
        },
      },
    },
  }));
}

function generatePaymentMixChart(report: ReportsData): string | null {
  const cash = report.summary.cashCollected;
  const upi = report.summary.upiCollected;
  const hasMix = cash + upi > 0;

  return renderOffscreenChart(640, 560, () => ({
    type: 'doughnut',
    data: {
      labels: hasMix ? ['Cash Collected', 'UPI Collected'] : ['No Payments'],
      datasets: [
        {
          data: hasMix ? [cash, upi] : [1],
          backgroundColor: hasMix ? ['#059669', '#C84B0A'] : ['#E2E8F0'],
          borderWidth: 4,
          borderColor: '#FFFFFF',
        },
      ],
    },
    options: {
      cutout: '66%',
      layout: { padding: { top: 20, right: 24, bottom: 16, left: 24 } },
      plugins: {
        legend: {
          display: true,
          position: 'bottom',
          labels: {
            color: '#1E293B',
            font: { size: 22, weight: 600 },
            boxWidth: 22,
            padding: 20,
          },
        },
      },
    },
  }));
}

function generateTopDishesChart(report: ReportsData): string | null {
  const dishes = report.bestDishes.slice(0, 6);
  if (dishes.length === 0) return null;

  return renderOffscreenChart(1180, 480, () => ({
    type: 'bar',
    data: {
      labels: dishes.map((d) =>
        d.name.length > 26 ? `${d.name.slice(0, 24)}...` : d.name
      ),
      datasets: [
        {
          label: 'Paid Revenue (INR)',
          data: dishes.map((d) => d.paid_revenue),
          backgroundColor: dishes.map((_, idx) => (idx === 0 ? '#C84B0A' : '#0B1220')),
          borderRadius: 10,
          barThickness: 34,
        },
      ],
    },
    options: {
      indexAxis: 'y',
      layout: { padding: { top: 14, right: 28, bottom: 10, left: 10 } },
      plugins: {
        legend: { display: false },
      },
      scales: {
        x: {
          beginAtZero: true,
          grid: { color: 'rgba(15, 23, 42, 0.08)' },
          border: { display: false },
          ticks: {
            color: '#475569',
            font: { size: 19 },
            callback: (val) => `Rs.${Number(val).toLocaleString('en-IN')}`,
          },
        },
        y: {
          grid: { display: false },
          ticks: {
            color: '#0F172A',
            font: { size: 21, weight: 600 },
          },
        },
      },
    },
  }));
}

export function downloadAiSummaryFancyPdf({
  restaurantName,
  periodLabel,
  range,
  questionAsked,
  report,
  insights,
}: AiSummaryPdfInput): void {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const pageWidth = 210;
  const pageHeight = 297;
  const marginX = 14;
  const contentWidth = pageWidth - marginX * 2;
  let y = 0;

  const setFill = (rgb: readonly [number, number, number]) => doc.setFillColor(rgb[0], rgb[1], rgb[2]);
  const setDraw = (rgb: readonly [number, number, number]) => doc.setDrawColor(rgb[0], rgb[1], rgb[2]);
  const setText = (rgb: readonly [number, number, number]) => doc.setTextColor(rgb[0], rgb[1], rgb[2]);

  const drawContinuationHeader = () => {
    setFill(COLORS.obsidian);
    doc.rect(0, 0, pageWidth, 14, 'F');
    setFill(COLORS.ember);
    doc.rect(0, 0, pageWidth, 1.8, 'F');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    setText(COLORS.white);
    doc.text(sanitizePdfText(restaurantName).toUpperCase(), marginX, 9.2);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    setText([203, 213, 225]);
    doc.text(
      `AI Sales Summary & Forecast  |  ${sanitizePdfText(periodLabel)}`,
      pageWidth - marginX,
      9.2,
      { align: 'right' }
    );
    y = 22;
  };

  const ensureSpace = (neededMm: number) => {
    if (y + neededMm > pageHeight - 16) {
      doc.addPage();
      drawContinuationHeader();
    }
  };

  // --- PAGE 1 MASTHEAD ---
  setFill(COLORS.obsidian);
  doc.rect(0, 0, pageWidth, 38, 'F');
  setFill(COLORS.ember);
  doc.rect(0, 0, pageWidth, 2.5, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  setText([253, 186, 116]);
  doc.text('AI SALES INTELLIGENCE & REVENUE FORECAST', marginX, 11.5);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(19);
  setText(COLORS.white);
  doc.text(sanitizePdfText(restaurantName), marginX, 20.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  setText([203, 213, 225]);
  doc.text(`Analysis Period: ${sanitizePdfText(periodLabel)}`, marginX, 28);

  // Right metadata pill on header
  const updatedStr = new Date(insights.generatedAt).toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
  setFill([24, 34, 54]);
  setDraw([51, 65, 85]);
  doc.roundedRect(pageWidth - marginX - 60, 9.5, 60, 21, 2.5, 2.5, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  setText([253, 186, 116]);
  doc.text(sanitizePdfText(insights.salesPrediction.horizonLabel).toUpperCase(), pageWidth - marginX - 56, 16);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  setText([226, 232, 240]);
  doc.text(`Confidence: ${insights.salesPrediction.confidenceLevel}`, pageWidth - marginX - 56, 21.2);
  doc.text(`Generated: ${sanitizePdfText(updatedStr)}`, pageWidth - marginX - 56, 26.2);

  y = 45;

  // --- KPI SUMMARY STRIP (4 CARDS) ---
  const cardGap = 3.5;
  const cardW = (contentWidth - cardGap * 3) / 4;
  const cardH = 24;

  const { summary } = report;
  const totalMix = summary.cashCollected + summary.upiCollected;
  const cashPct = totalMix > 0 ? Math.round((summary.cashCollected / totalMix) * 100) : 0;
  const upiPct = totalMix > 0 ? 100 - cashPct : 0;
  const aov = summary.paidOrdersCount > 0 ? summary.collectedRevenue / summary.paidOrdersCount : 0;

  // Card 1: Obsidian Collected Revenue
  setFill(COLORS.obsidian);
  doc.roundedRect(marginX, y, cardW, cardH, 2.5, 2.5, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.2);
  setText([253, 186, 116]);
  doc.text('COLLECTED REVENUE', marginX + 3.5, y + 6);
  doc.setFontSize(12);
  setText(COLORS.white);
  doc.text(fmtRs(summary.collectedRevenue), marginX + 3.5, y + 13.5);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7);
  setText([203, 213, 225]);
  doc.text(`${summary.paidOrdersCount} paid / ${summary.totalOrders} orders`, marginX + 3.5, y + 19.5);

  // Card 2: Cash vs UPI
  const c2x = marginX + cardW + cardGap;
  setFill(COLORS.white);
  setDraw(COLORS.slate200);
  doc.roundedRect(c2x, y, cardW, cardH, 2.5, 2.5, 'FD');
  setFill(COLORS.emerald);
  doc.roundedRect(c2x, y, cardW, 1.5, 1, 1, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.2);
  setText(COLORS.slate600);
  doc.text('CASH VS UPI SPLIT', c2x + 3.5, y + 6);
  doc.setFontSize(11.5);
  setText(COLORS.slate950);
  doc.text(`${cashPct}% / ${upiPct}%`, c2x + 3.5, y + 13.5);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.8);
  setText(COLORS.slate600);
  doc.text(`C:${fmtRsWhole(summary.cashCollected)} U:${fmtRsWhole(summary.upiCollected)}`, c2x + 3.5, y + 19.5);

  // Card 3: AOV & Pending
  const c3x = marginX + (cardW + cardGap) * 2;
  setFill(COLORS.white);
  setDraw(COLORS.slate200);
  doc.roundedRect(c3x, y, cardW, cardH, 2.5, 2.5, 'FD');
  setFill(COLORS.slate800);
  doc.roundedRect(c3x, y, cardW, 1.5, 1, 1, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.2);
  setText(COLORS.slate600);
  doc.text('AVG BILL & PENDING', c3x + 3.5, y + 6);
  doc.setFontSize(11.5);
  setText(COLORS.slate950);
  doc.text(fmtRs(aov), c3x + 3.5, y + 13.5);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.8);
  setText(COLORS.slate600);
  doc.text(`Pend: ${fmtRsWhole(summary.pendingAmount)} | Ref: ${fmtRsWhole(summary.refundedAmount)}`, c3x + 3.5, y + 19.5);

  // Card 4: AI Projected Revenue
  const c4x = marginX + (cardW + cardGap) * 3;
  setFill(COLORS.emberLight);
  setDraw(COLORS.emberBorder);
  doc.roundedRect(c4x, y, cardW, cardH, 2.5, 2.5, 'FD');
  setFill(COLORS.ember);
  doc.roundedRect(c4x, y, cardW, 1.5, 1, 1, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.2);
  setText(COLORS.ember);
  doc.text('AI FORECAST RANGE', c4x + 3.5, y + 6);
  doc.setFontSize(10.5);
  setText(COLORS.slate950);
  doc.text(
    `${fmtRsWhole(insights.salesPrediction.projectedRevenueMin)} - ${fmtRsWhole(
      insights.salesPrediction.projectedRevenueMax
    )}`,
    c4x + 3.5,
    y + 13.5
  );
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7);
  setText(COLORS.slate800);
  doc.text(
    `~${insights.salesPrediction.projectedOrders} orders (${insights.salesPrediction.confidenceLevel})`,
    c4x + 3.5,
    y + 19.5
  );

  y += cardH + 6;

  // --- CUSTOM QUESTION & DIRECT ANSWER (IF ANY) ---
  if (insights.questionAnswer) {
    const cleanQ = questionAsked ? sanitizePdfText(questionAsked) : '';
    const cleanA = sanitizePdfText(insights.questionAnswer);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    const answerLines = doc.splitTextToSize(cleanA, contentWidth - 12) as string[];
    const qLines = cleanQ ? (doc.splitTextToSize(`Focus: "${cleanQ}"`, contentWidth - 12) as string[]) : [];
    const boxH = 10 + qLines.length * 4.2 + answerLines.length * 4.4 + 3;

    ensureSpace(boxH + 4);
    setFill(COLORS.emberLight);
    setDraw(COLORS.emberBorder);
    doc.roundedRect(marginX, y, contentWidth, boxH, 2.5, 2.5, 'FD');
    setFill(COLORS.ember);
    doc.rect(marginX, y, 2, boxH, 'F');

    let innerY = y + 6;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    setText(COLORS.ember);
    doc.text('ANSWER TO YOUR QUESTION', marginX + 6, innerY);
    innerY += 4.5;

    if (qLines.length > 0) {
      doc.setFont('helvetica', 'italic');
      doc.setFontSize(8.2);
      setText(COLORS.slate600);
      for (const ql of qLines) {
        doc.text(ql, marginX + 6, innerY);
        innerY += 4.2;
      }
      innerY += 0.8;
    }

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    setText(COLORS.slate950);
    for (const al of answerLines) {
      doc.text(al, marginX + 6, innerY);
      innerY += 4.4;
    }
    y += boxH + 6;
  }

  // --- VISUAL ANALYTICS GRAPHS (TREND + FORECAST & PAYMENT MIX) ---
  const trendChartImg = generateTrendAndForecastChart(report, insights);
  const paymentChartImg = generatePaymentMixChart(report);

  if (trendChartImg && paymentChartImg) {
    const graphBoxH = 66;
    ensureSpace(graphBoxH + 6);

    const leftW = 114;
    const rightW = contentWidth - leftW - 4;

    // Left Chart Card
    setFill(COLORS.white);
    setDraw(COLORS.slate200);
    doc.roundedRect(marginX, y, leftW, graphBoxH, 2.5, 2.5, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    setText(COLORS.slate950);
    doc.text('Revenue Trend & AI Forecast Trajectory', marginX + 4, y + 6.5);
    doc.addImage(trendChartImg, 'PNG', marginX + 2.5, y + 9, leftW - 5, graphBoxH - 12);

    // Right Chart Card
    const rx = marginX + leftW + 4;
    setFill(COLORS.white);
    setDraw(COLORS.slate200);
    doc.roundedRect(rx, y, rightW, graphBoxH, 2.5, 2.5, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    setText(COLORS.slate950);
    doc.text('Payment Collection Mix', rx + 4, y + 6.5);
    doc.addImage(paymentChartImg, 'PNG', rx + 2.5, y + 9, rightW - 5, graphBoxH - 12);

    y += graphBoxH + 6;
  }

  // --- EXECUTIVE SALES REVIEW & FORECAST BASIS ---
  const reviewText = sanitizePdfText(insights.executiveReview);
  const peakText = sanitizePdfText(insights.salesPrediction.expectedPeakNote);
  const basisText = sanitizePdfText(insights.salesPrediction.forecastBasis);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  const reviewLines = doc.splitTextToSize(reviewText, contentWidth - 10) as string[];
  const peakLines = peakText ? (doc.splitTextToSize(`Peak Outlook: ${peakText}`, contentWidth - 10) as string[]) : [];
  const basisLines = basisText ? (doc.splitTextToSize(`Forecast Basis: ${basisText}`, contentWidth - 10) as string[]) : [];

  const reviewBoxH =
    12 +
    reviewLines.length * 4.5 +
    (peakLines.length + basisLines.length > 0 ? 4 + (peakLines.length + basisLines.length) * 4.1 : 0) +
    4;

  ensureSpace(reviewBoxH + 5);
  setFill(COLORS.white);
  setDraw(COLORS.slate200);
  doc.roundedRect(marginX, y, contentWidth, reviewBoxH, 2.5, 2.5, 'FD');
  setFill(COLORS.slate50);
  doc.roundedRect(marginX, y, contentWidth, 8, 2.5, 2.5, 'F');
  setDraw(COLORS.slate200);
  doc.line(marginX, y + 8, marginX + contentWidth, y + 8);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  setText(COLORS.slate800);
  doc.text('EXECUTIVE SALES REVIEW', marginX + 5, y + 5.3);

  let ry = y + 13;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  setText(COLORS.slate950);
  for (const rl of reviewLines) {
    doc.text(rl, marginX + 5, ry);
    ry += 4.5;
  }

  if (peakLines.length + basisLines.length > 0) {
    ry += 1.5;
    setDraw(COLORS.slate100);
    doc.line(marginX + 5, ry, marginX + contentWidth - 5, ry);
    ry += 4;
    doc.setFontSize(8);
    setText(COLORS.slate600);
    for (const pl of [...peakLines, ...basisLines]) {
      doc.text(pl, marginX + 5, ry);
      ry += 4.1;
    }
  }

  y += reviewBoxH + 6;

  // --- TOP SELLING DISHES CHART ---
  const dishesChartImg = generateTopDishesChart(report);
  if (dishesChartImg) {
    const dishesBoxH = 68;
    ensureSpace(dishesBoxH + 6);
    setFill(COLORS.white);
    setDraw(COLORS.slate200);
    doc.roundedRect(marginX, y, contentWidth, dishesBoxH, 2.5, 2.5, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    setText(COLORS.slate950);
    doc.text('Top-Performing Dishes by Paid Revenue', marginX + 5, y + 6.5);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    setText(COLORS.slate600);
    doc.text(
      `Highlighted bar marks #1 revenue driver (${sanitizePdfText(report.bestDishes[0]?.name || '')})`,
      pageWidth - marginX - 5,
      y + 6.5,
      { align: 'right' }
    );
    doc.addImage(dishesChartImg, 'PNG', marginX + 4, y + 9, contentWidth - 8, dishesBoxH - 12);
    y += dishesBoxH + 6;
  }

  // --- KEY INSIGHTS GRID ---
  if (insights.keyInsights.length > 0) {
    ensureSpace(28);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    setText(COLORS.slate950);
    doc.text('KEY OPERATIONAL INSIGHTS', marginX, y + 3);
    y += 6.5;

    const colW = (contentWidth - 4) / 2;
    for (let i = 0; i < insights.keyInsights.length; i += 2) {
      const leftItem = insights.keyInsights[i];
      const rightItem = insights.keyInsights[i + 1];

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.2);
      const lLines = doc.splitTextToSize(sanitizePdfText(leftItem.detail), colW - 8) as string[];
      const rLines = rightItem
        ? (doc.splitTextToSize(sanitizePdfText(rightItem.detail), colW - 8) as string[])
        : [];
      const maxLines = Math.max(lLines.length, rLines.length);
      const rowH = Math.max(20, 11 + maxLines * 4 + 3);

      ensureSpace(rowH + 3);

      const drawInsightCard = (item: typeof leftItem, lines: string[], xPos: number) => {
        const bg =
          item.tone === 'positive'
            ? COLORS.emeraldBg
            : item.tone === 'warning'
              ? COLORS.amberBg
              : COLORS.skyBg;
        const border =
          item.tone === 'positive'
            ? COLORS.emeraldBorder
            : item.tone === 'warning'
              ? COLORS.amberBorder
              : COLORS.skyBorder;
        const titleColor =
          item.tone === 'positive'
            ? COLORS.emerald
            : item.tone === 'warning'
              ? COLORS.amber
              : COLORS.sky;

        setFill(bg);
        setDraw(border);
        doc.roundedRect(xPos, y, colW, rowH, 2.2, 2.2, 'FD');

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8.5);
        setText(titleColor);
        doc.text(sanitizePdfText(item.title), xPos + 4, y + 6);

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8);
        setText(COLORS.slate800);
        let ty = y + 11;
        for (const line of lines) {
          doc.text(line, xPos + 4, ty);
          ty += 4;
        }
      };

      drawInsightCard(leftItem, lLines, marginX);
      if (rightItem) {
        drawInsightCard(rightItem, rLines, marginX + colW + 4);
      }

      y += rowH + 3.5;
    }
    y += 2.5;
  }

  // --- MENU & CATEGORY RECOMMENDATIONS ---
  if (insights.menuActions.length > 0) {
    ensureSpace(26);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    setText(COLORS.slate950);
    doc.text('MENU & CATEGORY RECOMMENDATIONS', marginX, y + 3);
    y += 6.5;

    for (const act of insights.menuActions) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.4);
      const recLines = doc.splitTextToSize(sanitizePdfText(act.recommendation), contentWidth - 10) as string[];
      const cardH = 10 + recLines.length * 4.2 + 3;
      ensureSpace(cardH + 3);

      setFill(COLORS.white);
      setDraw(COLORS.slate200);
      doc.roundedRect(marginX, y, contentWidth, cardH, 2, 2, 'FD');

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.8);
      setText(COLORS.slate950);
      doc.text(sanitizePdfText(act.target), marginX + 4.5, y + 6);

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.8);
      setText(COLORS.emerald);
      doc.text(`+ ${sanitizePdfText(act.expectedImpact)}`, pageWidth - marginX - 4.5, y + 6, {
        align: 'right',
      });

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.3);
      setText(COLORS.slate600);
      let ay = y + 11;
      for (const rl of recLines) {
        doc.text(rl, marginX + 4.5, ay);
        ay += 4.2;
      }
      y += cardH + 2.8;
    }
    y += 3;
  }

  // --- RECOMMENDED ACTION CHECKLIST ---
  if (insights.nextSteps.length > 0) {
    ensureSpace(24);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    setText(COLORS.slate950);
    doc.text('RECOMMENDED ACTION CHECKLIST', marginX, y + 3);
    y += 7;

    insights.nextSteps.forEach((step, idx) => {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.5);
      const stepLines = doc.splitTextToSize(sanitizePdfText(step), contentWidth - 14) as string[];
      const rowH = Math.max(8, stepLines.length * 4.3 + 2.5);
      ensureSpace(rowH + 2);

      setFill(COLORS.ember);
      doc.circle(marginX + 3.2, y + 2.8, 2.5, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.5);
      setText(COLORS.white);
      doc.text(String(idx + 1), marginX + 3.2, y + 3.7, { align: 'center' });

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.5);
      setText(COLORS.slate800);
      let sy = y + 3.7;
      for (const sl of stepLines) {
        doc.text(sl, marginX + 8.5, sy);
        sy += 4.3;
      }
      y += rowH + 1.5;
    });
  }

  // --- PAGE FOOTERS ON ALL PAGES ---
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    setDraw(COLORS.slate200);
    doc.line(marginX, pageHeight - 12, pageWidth - marginX, pageHeight - 12);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    setText(COLORS.slate400);
    doc.text(
      `${sanitizePdfText(restaurantName)} - AI Sales Review & Forecast Report`,
      marginX,
      pageHeight - 7.5
    );
    doc.text(`Page ${p} of ${totalPages}`, pageWidth - marginX, pageHeight - 7.5, {
      align: 'right',
    });
  }

  const slug =
    restaurantName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'restaurant';
  doc.save(`${slug}-ai-sales-summary-${range}.pdf`);
}
