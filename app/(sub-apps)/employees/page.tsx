"use client";
import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { supabaseServiceWork } from '../../../lib/supabase-servicework';
import * as XLSX from 'xlsx';
import html2canvas from 'html2canvas';

type CellData = { shift: 'D' | 'N' | 'O' | 'NOT' | 'PL'; isOT: boolean; is6S?: boolean };
type ScheduleState = Record<string, CellData>;
type HolidayState = Record<string, string>;

const formatDateStr = (date: Date) => {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

// 🌟 ฟังก์ชันทำความสะอาดชื่อ (ตัด MR., นามสกุล และทำ Capitalize)
const formatEmpNameForLine = (fullName: string) => {
  if (!fullName) return '-';
  // ตัดคำนำหน้า
  let cleanName = fullName.replace(/^(MR\.|MR |MS\.|MS |MISS )/i, '').trim();
  // ตัดนามสกุล (เอาแค่คำแรก)
  cleanName = cleanName.split(' ')[0];
  // ทำให้ตัวแรกพิมพ์ใหญ่ ตัวต่อไปพิมพ์เล็ก
  return cleanName.charAt(0).toUpperCase() + cleanName.slice(1).toLowerCase();
};

export default function ShiftRosterPro() {
  const [startDate, setStartDate] = useState(() => {
    const now = new Date();
    return formatDateStr(new Date(now.getFullYear(), now.getMonth(), 1));
  });
  const [endDate, setEndDate] = useState(() => {
    const now = new Date();
    return formatDateStr(new Date(now.getFullYear(), now.getMonth() + 1, 0));
  });
  
  const [adminDept, setAdminDept] = useState('');
  const channelRef = useRef<any>(null);

  useEffect(() => {
    const dept = localStorage.getItem('activeDepartment');
    if (dept) {
      setAdminDept(dept);
    } else {
      alert("ไม่พบข้อมูลแผนก กรุณาล็อคอินเข้าสู่ระบบก่อนครับ!");
    }
  }, []);
  
  const [employees, setEmployees] = useState<any[]>([]);
  const [schedule, setSchedule] = useState<ScheduleState>({});
  const [backupSchedule, setBackupSchedule] = useState<ScheduleState>({});
  const [holidays, setHolidays] = useState<HolidayState>({});
  
  const [isLoading, setIsLoading] = useState(true);
  const [isEditMode, setIsEditMode] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isCapturing, setIsCapturing] = useState(false); 

  const [activeTool, setActiveTool] = useState<'D' | 'N' | 'O' | 'NOT' | 'PL' | 'OT' | '6S' | 'ERASE'>('D');
  const [isDragging, setIsDragging] = useState(false);
  
  const [newEmpId, setNewEmpId] = useState('');
  const [newEmpName, setNewEmpName] = useState('');
  const [newEmpShift, setNewEmpShift] = useState(''); 
  const [newEmpGroup, setNewEmpGroup] = useState(''); 

  const [selectedForExport, setSelectedForExport] = useState<string[]>([]);
  const [violations, setViolations] = useState<string[]>([]);

  const [editingEmp, setEditingEmp] = useState<any>(null);
  const [editForm, setEditForm] = useState<{emp_id: string; name: string; nickname: string; phone: string; line_name: string; photo_url: string; photo_file: File | null; photo_preview: string}>({
    emp_id: '', name: '', nickname: '', phone: '', line_name: '', photo_url: '', photo_file: null, photo_preview: '',
  });
  const [isUploading, setIsUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // 🌟 State สำหรับระบบสรุป OT 🌟
  const [isOtSummaryModalOpen, setIsOtSummaryModalOpen] = useState(false);
  const [selectedOtDates, setSelectedOtDates] = useState<string[]>([]);
  const [otSummaryText, setOtSummaryText] = useState('');

  const dateList = useMemo(() => {
    const list: Date[] = [];
    const current = new Date(startDate);
    const end = new Date(endDate);
    if (current > end) return []; 
    while (current <= end) {
      list.push(new Date(current));
      current.setDate(current.getDate() + 1);
    }
    return list;
  }, [startDate, endDate]);

  const loadInitialData = useCallback(async () => {
    if (!adminDept) return;
    setIsLoading(true);
    try {
      const { data: empData, error: empErr } = await supabaseServiceWork
        .from('employees')
        .select('*')
        .eq('DepartmentID', adminDept);
        
      if (empErr) throw empErr;
      
      const loadedEmps = empData || [];
      setEmployees(loadedEmps);
      setSelectedForExport(loadedEmps.map(e => e.id));

      const empIds = loadedEmps.map(e => e.id);
      if (empIds.length === 0) {
        setSchedule({});
        setBackupSchedule({});
        setIsLoading(false);
        return;
      }

      const { data: schedData, error: schedErr } = await supabaseServiceWork
        .from('schedules')
        .select('*')
        .gte('work_date', startDate)
        .lte('work_date', endDate)
        .in('employee_id', empIds);

      if (schedErr) throw schedErr;

      const loadedSchedule: ScheduleState = {};
      if (schedData) {
        schedData.forEach(row => {
          loadedSchedule[`${row.employee_id}_${row.work_date}`] = {
            shift: row.shift_code as 'D'|'N'|'O'|'NOT'|'PL',
            isOT: row.is_ot,
            is6S: row.is_6s || false
          };
        });
      }
      setSchedule(loadedSchedule);
      setBackupSchedule(loadedSchedule);
    } catch (error: any) {
      console.error("Error loading data:", error);
    } finally {
      setIsLoading(false);
    }
  }, [startDate, endDate, adminDept]);

  useEffect(() => {
    if (adminDept) loadInitialData();
  }, [loadInitialData, adminDept]);

  useEffect(() => {
    if (adminDept) {
      const channel = supabaseServiceWork.channel(`roster_sync_${adminDept}`);
      channelRef.current = channel;

      channel
        .on('broadcast', { event: 'sync_cell' }, (payload) => {
          const { empId, dateStr, cellData } = payload.payload;
          setSchedule(prev => {
            const newState = { ...prev };
            if (cellData === null) delete newState[`${empId}_${dateStr}`]; 
            else newState[`${empId}_${dateStr}`] = cellData; 
            return newState;
          });
        })
        .on('broadcast', { event: 'roster_saved' }, () => {
          loadInitialData(); 
        })
        .subscribe();

      return () => { supabaseServiceWork.removeChannel(channel); };
    }
  }, [adminDept, loadInitialData]);

  const sortedEmployees = [...employees].sort((a, b) => {
    const shiftOrder: Record<string, number> = { '': 0, 'A': 1, 'B': 2 };
    const orderA = shiftOrder[a.shift_team || ''] ?? 99;
    const orderB = shiftOrder[b.shift_team || ''] ?? 99;
    if (orderA !== orderB) return orderA - orderB;
    const groupA = Number(a.group_team) || 0;
    const groupB = Number(b.group_team) || 0;
    if (groupA !== groupB) return groupA - groupB;
    return a.name.localeCompare(b.name);
  });

  const employeesToRender = isCapturing 
    ? sortedEmployees.filter(emp => selectedForExport.includes(emp.id)) 
    : sortedEmployees;

  const getDayDetails = (date: Date) => {
    return {
      dayName: date.toLocaleString('th-TH', { weekday: 'short' }),
      dayNum: date.getDate(),
      isSunday: date.getDay() === 0,
      isWeekend: date.getDay() === 0 || date.getDay() === 6
    };
  };

  const handleDateRangeChange = (field: 'start' | 'end', value: string) => {
    if (!value) return;
    if (isEditMode) {
      if (!confirm('ข้อมูลยังไม่ได้บันทึก ยืนยันที่จะเปลี่ยนช่วงเวลาหรือไม่?')) return;
    }
    const newStart = field === 'start' ? value : startDate;
    const newEnd = field === 'end' ? value : endDate;
    setStartDate(newStart);
    setEndDate(newEnd);
    setIsEditMode(false);
    setViolations([]);
    setHolidays({});
  };

  const toggleEditMode = (mode: boolean) => {
    if (!mode && isEditMode) {
      const hasChanges = JSON.stringify(schedule) !== JSON.stringify(backupSchedule);
      if (hasChanges) {
        if (!confirm('ข้อมูลยังไม่ได้บันทึก หากออกจากโหมดแก้ไข ข้อมูลที่เปลี่ยนจะถูกยกเลิก แน่ใจหรือไม่?')) return;
        setSchedule(backupSchedule);
      }
    }
    setIsEditMode(mode);
  };

  const applyToolToCell = (empId: string, dateStr: string) => {
    if (!isEditMode) return; 
    const key = `${empId}_${dateStr}`;
    setSchedule(prev => {
      const currentCell = prev[key];
      if (activeTool === 'ERASE' && !currentCell) return prev;
      if (activeTool === 'OT' && currentCell?.isOT === true) return prev;
      if (activeTool === '6S' && currentCell?.is6S === true) return prev; 

      const newState = { ...prev };
      let newCellData: CellData | null = null;

      if (activeTool === 'ERASE') {
        delete newState[key];
        newCellData = null;
      } else if (activeTool === 'OT') {
        if (currentCell && (currentCell.shift === 'D' || currentCell.shift === 'N')) {
          newCellData = { ...currentCell, isOT: true };
          newState[key] = newCellData; 
        } else return prev;
      } else if (activeTool === '6S') {
        if (currentCell) {
          newCellData = { ...currentCell, is6S: true };
          newState[key] = newCellData; 
        } else return prev;
      } else {
        newCellData = { 
          shift: activeTool as 'D'|'N'|'O'|'NOT'|'PL', 
          isOT: (activeTool === 'O' || activeTool === 'NOT' || activeTool === 'PL') ? false : (currentCell?.isOT || false),
          is6S: currentCell?.is6S || false 
        };
        newState[key] = newCellData;
      }

      if (channelRef.current) {
        channelRef.current.send({
          type: 'broadcast', event: 'sync_cell', payload: { empId, dateStr, cellData: newCellData }
        }).catch(() => {});
      }
      return newState;
    });
  };

  const handleMouseDown = (empId: string, dateStr: string) => {
    if (!isEditMode) return;
    setIsDragging(true);
    applyToolToCell(empId, dateStr);
  };

  const handleMouseEnter = (empId: string, dateStr: string) => {
    if (isDragging && isEditMode) applyToolToCell(empId, dateStr);
  };

  useEffect(() => {
    const handleMouseUp = () => setIsDragging(false);
    window.addEventListener('mouseup', handleMouseUp);
    return () => window.removeEventListener('mouseup', handleMouseUp);
  }, []);

  useEffect(() => {
    const newViolations: string[] = [];
    employees.forEach(emp => {
      let consecutiveWorkDays = 0;
      dateList.forEach(date => {
        const dateStr = formatDateStr(date);
        const cell = schedule[`${emp.id}_${dateStr}`];
        if (cell && (cell.shift === 'D' || cell.shift === 'N')) {
          consecutiveWorkDays++;
          if (consecutiveWorkDays > 6 && !newViolations.includes(emp.id)) newViolations.push(emp.id);
        } else consecutiveWorkDays = 0;
      });
    });
    setViolations(newViolations);
  }, [schedule, employees, dateList]);

  const handleAddEmployee = async () => {
    if (!newEmpId.trim() || !newEmpName.trim()) return alert('กรุณากรอกรหัสและชื่อพนักงานให้ครบ');
    if (employees.some(e => e.id === newEmpId.trim())) return alert('รหัสพนักงานนี้มีในระบบแล้ว');

    try {
      const { error } = await supabaseServiceWork.from('employees').insert({
        id: newEmpId.trim(),
        name: newEmpName.trim(),
        role: 'Staff',
        shift_team: newEmpShift,
        group_team: newEmpGroup,
        DepartmentID: adminDept
      });
      if (error) throw error;
      alert('เพิ่มพนักงานสำเร็จ!');
      setNewEmpId(''); setNewEmpName(''); setNewEmpShift(''); setNewEmpGroup('');
      loadInitialData(); 
    } catch (err: any) { alert(`เพิ่มพนักงานพัง: ${err.message}`); }
  };

  const handleDeleteEmployee = async (empId: string, empName: string) => {
    if (!isEditMode) return;
    if (confirm(`ยืนยันการลบพนักงาน "${empName}" ออกจากระบบถาวร?`)) {
      try {
        const { error } = await supabaseServiceWork.from('employees').delete().eq('id', empId);
        if (error) throw error;
        loadInitialData();
        setEditingEmp(null); 
      } catch (err: any) { alert(`ลบพนักงานไม่สำเร็จ: ${err.message}`); }
    }
  };

  const handleOpenEditModal = (emp: any) => {
    setEditingEmp(emp);
    setEditForm({
      emp_id: emp.id || '',
      name: emp.name || '',
      nickname: emp.nickname || '',
      phone: emp.phone || '',
      line_name: emp.line_name || '',
      photo_url: emp.photo_url || '',
      photo_file: null,
      photo_preview: ''
    });
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      const file = e.target.files[0];
      setEditForm(prev => ({
        ...prev,
        photo_file: file,
        photo_preview: URL.createObjectURL(file) 
      }));
    }
  };

  const handleSaveEmpDetails = async () => {
    setIsUploading(true);
    try {
      let finalPhotoUrl = editForm.photo_url;

      if (editForm.photo_file) {
        const fileExt = editForm.photo_file.name.split('.').pop();
        const fileName = `${editingEmp.id}-${Date.now()}.${fileExt}`;
        
        const { error: uploadError } = await supabaseServiceWork.storage
          .from('profiles')
          .upload(fileName, editForm.photo_file, { upsert: true });

        if (uploadError) throw uploadError;

        const { data: publicUrlData } = supabaseServiceWork.storage
          .from('profiles')
          .getPublicUrl(fileName);

        finalPhotoUrl = publicUrlData.publicUrl;
      }

      const { error: updateError } = await supabaseServiceWork.from('employees')
        .update({
          id: editForm.emp_id,
          name: editForm.name,
          nickname: editForm.nickname.trim() || null,
          phone: editForm.phone,
          line_name: editForm.line_name,
          photo_url: finalPhotoUrl
        })
        .eq('id', editingEmp.id);
      
      if (updateError) throw updateError;
      
      alert('อัปเดตข้อมูลพนักงานสำเร็จ!');
      setEditingEmp(null);
      loadInitialData(); 
    } catch (err: any) {
      alert(`อัปเดตพัง: ${err.message}`);
    } finally {
      setIsUploading(false);
    }
  };

  const handleToggleHoliday = (date: Date) => {
    if (!isEditMode) return;
    const dateStr = formatDateStr(date);
    const displayDate = date.toLocaleString('th-TH', { day: 'numeric', month: 'short' });
    const currentName = holidays[dateStr] || '';
    const newHolidayName = prompt(`ตั้งชื่อวันหยุดพิเศษ สำหรับวันที่ ${displayDate}:\n(ลบข้อความออกและกด OK เพื่อยกเลิก)`, currentName);
    if (newHolidayName !== null) {
      setHolidays(prev => {
        const newState = { ...prev };
        if (newHolidayName.trim() === '') delete newState[dateStr];
        else newState[dateStr] = newHolidayName.trim();
        return newState;
      });
    }
  };

  const calculateSummary = (empId: string) => {
    let d = 0, n = 0, ot = 0, off = 0;
    dateList.forEach(date => {
      const dateStr = formatDateStr(date);
      const cell = schedule[`${empId}_${dateStr}`];
      if (cell) {
        if (cell.shift === 'D') d++;
        if (cell.shift === 'N') n++;
        if (cell.shift === 'O' || cell.shift === 'NOT' || cell.shift === 'PL') off++;
        if (cell.isOT) ot++;
      }
    });
    return { d, n, off, ot };
  };

  const handleToggleSelectAll = () => {
    if (selectedForExport.length === employees.length) setSelectedForExport([]);
    else setSelectedForExport(employees.map(e => e.id));
  };

  const handleToggleSelectEmp = (empId: string) => {
    setSelectedForExport(prev => prev.includes(empId) ? prev.filter(id => id !== empId) : [...prev, empId]);
  };

  const handleSaveToSupabase = async () => {
    if (Object.keys(schedule).length === 0 && Object.keys(backupSchedule).length === 0) return alert('ไม่มีข้อมูลให้บันทึกครับ');
    setIsSaving(true);
    try {
      const keysToDelete = Object.keys(backupSchedule).filter(k => !schedule[k]);
      for (const key of keysToDelete) {
        const [empId, dateStr] = key.split('_');
        await supabaseServiceWork.from('schedules').delete().match({ employee_id: empId, work_date: dateStr });
      }

      const upsertData = Object.entries(schedule).map(([key, value]) => {
        const [empId, dateStr] = key.split('_');
        return { employee_id: empId, work_date: dateStr, shift_code: value.shift, is_ot: value.isOT, is_6s: value.is6S || false };
      });

      if (upsertData.length > 0) {
        const { error } = await supabaseServiceWork.from('schedules').upsert(upsertData, { onConflict: 'employee_id, work_date' });
        if (error) throw error;
      }

      if (channelRef.current) {
        channelRef.current.send({ type: 'broadcast', event: 'roster_saved', payload: {} }).catch(() => {});
      }

      alert('บันทึกสำเร็จเรียบร้อยครับ!');
      setIsEditMode(false);
      loadInitialData(); 
    } catch (error: any) { alert(`บันทึกไม่สำเร็จ: ${error.message}`); } 
    finally { setIsSaving(false); }
  };

  const handleExportExcel = () => {
    if (selectedForExport.length === 0) return alert('กรุณาเลือกพนักงานเพื่อส่งออกครับ!');

    const headers = ['empid', 'name'];
    dateList.forEach(date => headers.push(formatDateStr(date).replace(/-/g, '/')));

    const excelData = [headers];

    sortedEmployees.filter(emp => selectedForExport.includes(emp.id)).forEach(emp => {
      const rowData = [emp.id, emp.name];
      dateList.forEach(date => {
        const dateStr = formatDateStr(date);
        let cellValue = '';
        if (holidays[dateStr]) cellValue = 'H';
        else {
          const cell = schedule[`${emp.id}_${dateStr}`];
          if (cell && (cell.shift === 'O' || cell.shift === 'NOT' || cell.shift === 'PL')) cellValue = cell.shift; 
        }
        rowData.push(cellValue);
      });
      excelData.push(rowData);
    });

    const worksheet = XLSX.utils.aoa_to_sheet(excelData);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, "swap"); 
    XLSX.writeFile(workbook, `SWD_Template.xlsx`); 
  };

  const handleCaptureImage = async () => {
    if (selectedForExport.length === 0) return alert('กรุณาเลือกพนักงานที่ต้องการจับภาพหน้าจอครับ!');
    setIsCapturing(true);
    setTimeout(async () => {
      const tableEl = document.getElementById('roster-capture-area');
      if (!tableEl) return setIsCapturing(false);
      try {
        const canvas = await html2canvas(tableEl, { backgroundColor: '#0f172a', scale: 2 });
        const image = canvas.toDataURL("image/png");
        const link = document.createElement('a');
        link.href = image;
        link.download = `Roster_Capture_${startDate}.png`;
        link.click();
      } catch (err) {
        alert('แคปจอไม่สำเร็จครับ ลองอีกครั้ง');
      } finally {
        setIsCapturing(false);
      }
    }, 300); 
  };

  // =================================================================
  // 🌟 ฟังก์ชันระบบสร้างสรุป OT สำหรับส่ง Line 🌟
  // =================================================================
  const handleToggleOtDate = (dateStr: string) => {
    setSelectedOtDates(prev => 
      prev.includes(dateStr) ? prev.filter(d => d !== dateStr) : [...prev, dateStr]
    );
  };

  const generateOtSummary = () => {
    if (selectedOtDates.length === 0) return setOtSummaryText('กรุณาเลือกวันที่ต้องการสรุปครับ');
    
    // เรียงวันที่จากน้อยไปมาก
    const sortedDates = [...selectedOtDates].sort((a, b) => new Date(a).getTime() - new Date(b).getTime());
    
    // หาวันที่แรกและวันที่สุดท้ายเพื่อทำหัวข้อ
    const firstDateObj = new Date(sortedDates[0]);
    const lastDateObj = new Date(sortedDates[sortedDates.length - 1]);
    const headerRangeStr = `${firstDateObj.toLocaleString('th-TH', { weekday: 'long' })}ที่ ${firstDateObj.getDate()} ${firstDateObj.toLocaleString('en-US', { month: 'long', year: 'numeric' })} - ${lastDateObj.toLocaleString('th-TH', { weekday: 'long' })}ที่ ${lastDateObj.getDate()} ${lastDateObj.toLocaleString('en-US', { month: 'long', year: 'numeric' })}`;

    let text = `📢 อัพเดตการทำงาน${headerRangeStr}\n\n`;

    sortedDates.forEach(dateStr => {
      const dObj = new Date(dateStr);
      const displayDate = `${dObj.toLocaleString('th-TH', { weekday: 'long' })}ที่ ${dObj.getDate()} ${dObj.toLocaleString('en-US', { month: 'long', year: 'numeric' })}`;
      
      text += `👉🏻รายชื่อคนที่มาทำ OT วัน${displayDate}\n`;
      
      const dayShift: string[] = [];
      const nightShift: string[] = [];

      // ค้นหาพนักงานที่มี OT ในวันที่กำหนด
      employees.forEach(emp => {
        const cell = schedule[`${emp.id}_${dateStr}`];
        if (cell && cell.isOT) {
          const cleanName = formatEmpNameForLine(emp.name);
          if (cell.shift === 'D') dayShift.push(`-${cleanName}`);
          else if (cell.shift === 'N') nightShift.push(`-${cleanName}`);
        }
      });

      // สรุปกะเช้า
      text += `กะเช้า 🌞\n`;
      if (dayShift.length > 0) {
        text += dayShift.join('\n') + '\n';
      } else {
        text += `ไม่มีคนมา\n`;
      }

      text += `\n`;

      // สรุปกะดึก
      text += `กะดึก 🌛\n`;
      if (nightShift.length > 0) {
        text += nightShift.join('\n') + '\n';
      } else {
        text += `ไม่มีคนมา\n`;
      }
      
      text += `\n`;
    });

    text += `ถ้ามีการเปลี่ยนแปลงจะอัพเดตให้ทราบอีกรอบค่ะ 🙏🏻`;
    setOtSummaryText(text);
  };

  // อัปเดตข้อความทันทีที่เปลี่ยนการเลือกวัน
  useEffect(() => {
    if (isOtSummaryModalOpen) generateOtSummary();
  }, [selectedOtDates, isOtSummaryModalOpen]);

  const handleCopyOtSummary = () => {
    if (!otSummaryText) return;
    navigator.clipboard.writeText(otSummaryText).then(() => {
      alert("คัดลอกข้อความสรุป OT เรียบร้อยแล้ว นำไปวางใน Line ได้เลย!");
      setIsOtSummaryModalOpen(false);
    }).catch(() => {
      alert("เกิดข้อผิดพลาดในการคัดลอก กรุณากด Ctrl+C เพื่อคัดลอกเองครับ");
    });
  };
  // =================================================================


  if (isLoading) {
    return <div className="min-h-screen bg-[#0f172a] flex items-center justify-center text-emerald-400"><i className="bi bi-arrow-repeat animate-spin text-5xl"></i></div>;
  }

  return (
    <div className="min-h-screen bg-[#0f172a] text-slate-200 p-6 font-sans select-none flex flex-col h-screen overflow-hidden relative">
      
      <div className="max-w-[1500px] w-full mx-auto flex flex-col md:flex-row justify-between items-start md:items-center mb-6 gap-4 shrink-0">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-3 tracking-tight text-white">
            <i className="bi bi-calendar3 text-emerald-400"></i> Roster <span className="text-emerald-400 font-light">Pro</span>
          </h1>
          <div className="flex flex-wrap items-center gap-3 mt-2">
            <div className="flex items-center gap-2">
              <span className="text-slate-400 font-medium text-sm">เริ่มต้น:</span>
              <input type="date" value={startDate} onChange={(e) => handleDateRangeChange('start', e.target.value)} className="bg-[#1e293b] border border-slate-700 text-white text-sm px-3 py-1.5 rounded-lg shadow-inner outline-none focus:border-emerald-500 [&::-webkit-calendar-picker-indicator]:filter-[invert(1)] cursor-pointer" />
            </div>
            <div className="flex items-center gap-2">
              <span className="text-slate-400 font-medium text-sm">สิ้นสุด:</span>
              <input type="date" value={endDate} onChange={(e) => handleDateRangeChange('end', e.target.value)} className="bg-[#1e293b] border border-slate-700 text-white text-sm px-3 py-1.5 rounded-lg shadow-inner outline-none focus:border-emerald-500 [&::-webkit-calendar-picker-indicator]:filter-[invert(1)] cursor-pointer" />
            </div>
            <button onClick={loadInitialData} className="w-8 h-8 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 flex items-center justify-center text-slate-300 transition-colors" title="รีเฟรชข้อมูลล่าสุด"><i className="bi bi-arrow-clockwise"></i></button>
            <span className="text-xs text-emerald-500/70 ml-1 font-medium bg-emerald-500/10 px-2 py-1 rounded-md">(รวม {dateList.length} วัน)</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-4">
          <div className="flex items-center bg-[#1e293b] p-1.5 rounded-xl border border-slate-700 shadow-inner">
            <button onClick={() => toggleEditMode(false)} className={`px-4 py-2 rounded-lg text-sm font-medium transition-all flex items-center gap-2 ${!isEditMode ? 'bg-blue-500 text-white shadow-md' : 'text-slate-400 hover:text-white'}`}><i className="bi bi-eye"></i> ดูข้อมูล</button>
            <button onClick={() => toggleEditMode(true)} className={`px-4 py-2 rounded-lg text-sm font-medium transition-all flex items-center gap-2 ${isEditMode ? 'bg-amber-500 text-white shadow-md' : 'text-slate-400 hover:text-white'}`}><i className="bi bi-pencil"></i> แก้ไข</button>
          </div>

          <div className="w-px h-8 bg-slate-700 hidden md:block"></div>

          {isEditMode && (
            <div className="flex items-center gap-2 animate-in fade-in slide-in-from-right-4 duration-300">
              <input type="text" value={newEmpId} onChange={e => setNewEmpId(e.target.value)} placeholder="รหัส..." className="w-20 bg-[#1e293b] border border-slate-700 text-white text-xs rounded-lg px-3 py-2.5 outline-none focus:border-emerald-500 font-medium" />
              <input type="text" value={newEmpName} onChange={e => setNewEmpName(e.target.value)} placeholder="ชื่อ-สกุล..." className="w-32 bg-[#1e293b] border border-slate-700 text-white text-xs rounded-lg px-3 py-2.5 outline-none focus:border-emerald-500 font-medium" />
              <select value={newEmpShift} onChange={e => setNewEmpShift(e.target.value)} className="w-20 bg-[#1e293b] border border-slate-700 text-white text-xs rounded-lg px-2 py-2.5 outline-none focus:border-emerald-500 font-medium appearance-none">
                <option value="">ไม่มีกะ</option><option value="A">Shift A</option><option value="B">Shift B</option>
              </select>
              <input type="text" value={newEmpGroup} onChange={e => setNewEmpGroup(e.target.value)} placeholder="กรุ๊ป (เช่น G1)" className="w-24 bg-[#1e293b] border border-slate-700 text-white text-xs rounded-lg px-3 py-2.5 outline-none focus:border-emerald-500 font-medium" />
              <button onClick={handleAddEmployee} className="bg-slate-700 hover:bg-slate-600 text-white px-3 py-2.5 rounded-lg text-xs font-medium border border-slate-600 transition-colors flex items-center gap-1"><i className="bi bi-person-plus"></i> เพิ่ม</button>
            </div>
          )}

          <div className="flex items-center gap-2">
            {/* 🌟 เพิ่มปุ่ม สรุป OT (ส่ง Line) ไว้ตรงนี้ 🌟 */}
            <button onClick={() => { setIsOtSummaryModalOpen(true); setSelectedOtDates([]); setOtSummaryText(''); }} className="bg-blue-600 hover:bg-blue-700 text-white px-4 py-2.5 rounded-lg text-sm font-bold transition-all shadow-md shadow-blue-500/20 flex items-center gap-2 active:scale-95">
              <i className="bi bi-card-text"></i> คัดลอกข้อความ
            </button>

            <button onClick={handleCaptureImage} className="bg-[#1e293b] hover:bg-cyan-900/50 text-cyan-400 border border-cyan-500/30 px-4 py-2.5 rounded-lg text-sm font-medium transition-all shadow-sm flex items-center gap-2 active:scale-95"><i className="bi bi-camera"></i> จับภาพหน้าจอ</button>
            <button onClick={handleExportExcel} className="bg-[#1e293b] hover:bg-emerald-900/50 text-emerald-400 border border-emerald-500/30 px-4 py-2.5 rounded-lg text-sm font-medium transition-all shadow-sm flex items-center gap-2 active:scale-95"><i className="bi bi-file-earmark-excel"></i> ส่งออก SWD</button>
            <button onClick={handleSaveToSupabase} disabled={!isEditMode || isSaving} className={`px-6 py-2.5 rounded-lg text-sm font-semibold transition-colors shadow-lg flex items-center gap-2 ${isEditMode && !isSaving ? 'bg-emerald-500 hover:bg-emerald-600 text-white shadow-emerald-500/20 active:scale-95' : 'bg-slate-800 text-slate-500 cursor-not-allowed border border-slate-700'}`}>
              {isSaving ? <><i className="bi bi-arrow-repeat animate-spin"></i> บันทึก...</> : <><i className="bi bi-cloud-arrow-up"></i> บันทึกตาราง</>}
            </button>
          </div>
        </div>
      </div>

      <div className={`max-w-[1500px] w-full mx-auto flex items-center gap-3 shrink-0 bg-[#1e293b]/50 p-2 rounded-xl border border-slate-700/50 transition-all duration-300 ${isEditMode ? 'mb-4 opacity-100 max-h-32 overflow-visible' : 'mb-0 opacity-0 max-h-0 border-transparent py-0 overflow-hidden'}`}>
        <span className="text-xs font-semibold text-slate-400 px-3 uppercase tracking-widest flex items-center gap-2"><i className="bi bi-brush"></i> พู่กัน:</span>
        <button onClick={() => setActiveTool('D')} className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold transition-all ${activeTool === 'D' ? 'bg-emerald-500 text-white shadow-md' : 'bg-[#0f172a] text-slate-400 hover:text-emerald-400'}`}><div className="w-2.5 h-2.5 rounded-full bg-emerald-400"></div> เช้า (D)</button>
        <button onClick={() => setActiveTool('N')} className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold transition-all ${activeTool === 'N' ? 'bg-orange-500 text-white shadow-md' : 'bg-[#0f172a] text-slate-400 hover:text-orange-400'}`}><div className="w-2.5 h-2.5 rounded-full bg-orange-400"></div> ดึก (N)</button>
        
        <div className="relative group">
          <button onClick={() => setActiveTool('O')} className={`flex items-center gap-2 px-3 py-2 rounded-lg text-sm font-semibold transition-all ${['O', 'NOT', 'PL'].includes(activeTool) ? 'bg-slate-600 text-white shadow-md' : 'bg-[#0f172a] text-slate-400 hover:text-white'}`}>
            <div className={`w-2.5 h-2.5 rounded-full ${activeTool === 'NOT' ? 'bg-purple-500' : activeTool === 'PL' ? 'bg-red-500' : 'bg-slate-400'}`}></div> 
            {activeTool === 'NOT' ? 'NOT' : activeTool === 'PL' ? 'PL' : 'หยุด (O)'}
            <i className="bi bi-chevron-down text-[10px] ml-1 opacity-50"></i>
          </button>
          <div className="absolute top-full left-0 mt-2 bg-[#1e293b] border border-slate-700 rounded-lg shadow-xl p-1.5 z-50 flex flex-col gap-1 min-w-[140px] opacity-0 invisible group-hover:opacity-100 group-hover:visible transition-all">
            <button onClick={() => setActiveTool('O')} className="flex items-center gap-2 px-3 py-1.5 rounded-md text-xs font-medium text-slate-300 hover:bg-slate-700 hover:text-white transition-colors"><div className="w-2 h-2 rounded-full bg-slate-400"></div> หยุด (O)</button>
            <button onClick={() => setActiveTool('NOT')} className="flex items-center gap-2 px-3 py-1.5 rounded-md text-xs font-medium text-purple-400 hover:bg-purple-500/20 transition-colors"><div className="w-2 h-2 rounded-full bg-purple-500"></div> ไม่มา OT (NOT)</button>
            <button onClick={() => setActiveTool('PL')} className="flex items-center gap-2 px-3 py-1.5 rounded-md text-xs font-medium text-red-400 hover:bg-red-500/20 transition-colors"><div className="w-2 h-2 rounded-full bg-red-500"></div> ลางาน (PL)</button>
          </div>
        </div>

        <div className="w-px h-6 bg-slate-700 mx-2"></div>
        <button onClick={() => setActiveTool('OT')} className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold transition-all border ${activeTool === 'OT' ? 'bg-amber-500/20 border-amber-500 text-amber-400 shadow-inner' : 'bg-[#0f172a] border-slate-700 text-slate-400 hover:text-amber-400'}`}><i className="bi bi-clock-history"></i> ป้าย OT (+OT)</button>
        <button onClick={() => setActiveTool('6S')} className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold transition-all border ${activeTool === '6S' ? 'bg-blue-500/20 border-blue-500 text-blue-400 shadow-inner' : 'bg-[#0f172a] border-slate-700 text-slate-400 hover:text-blue-400'}`}><i className="bi bi-stars"></i> ป้าย 6S (+6S)</button>
        <button onClick={() => setActiveTool('ERASE')} className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold transition-all border ${activeTool === 'ERASE' ? 'bg-red-500/20 border-red-500 text-red-400' : 'bg-[#0f172a] border-slate-700 text-slate-400 hover:text-red-400'}`}><i className="bi bi-eraser"></i> ยางลบ</button>
      </div>

      <div className="max-w-[1500px] w-full mx-auto bg-[#1e293b]/50 border border-slate-700/50 rounded-2xl flex-1 flex flex-col overflow-hidden shadow-2xl relative">
        <div className="overflow-auto custom-scrollbar flex-1 relative will-change-transform">
          <table id="roster-capture-area" className="w-max min-w-max border-separate border-spacing-0 bg-[#0f172a]">
            <thead className="sticky top-0 z-40 bg-[#0f172a]">
              <tr className="text-slate-400 text-xs shadow-sm">
                <th className="sticky left-0 top-0 z-50 w-[230px] min-w-[230px] max-w-[230px] bg-[#0f172a] p-3 text-left font-semibold border-b border-r border-slate-700 bg-clip-padding">
                  <div className="flex items-center gap-3">
                    <input type="checkbox" title="เลือกทั้งหมด" checked={selectedForExport.length === employees.length && employees.length > 0} onChange={handleToggleSelectAll} className="w-4 h-4 rounded cursor-pointer accent-emerald-500" />
                    <span>รหัส & พนักงาน ({employees.length} คน)</span>
                  </div>
                </th>
                <th className="sticky left-[230px] top-0 z-50 w-[44px] min-w-[44px] max-w-[44px] bg-[#0f172a] p-1 border-b border-r border-slate-700 text-center text-emerald-400 font-medium bg-clip-padding">Day</th>
                <th className="sticky left-[274px] top-0 z-50 w-[44px] min-w-[44px] max-w-[44px] bg-[#0f172a] p-1 border-b border-r border-slate-700 text-center text-orange-400 font-medium bg-clip-padding">Night</th>
                <th className="sticky left-[318px] top-0 z-50 w-[44px] min-w-[44px] max-w-[44px] bg-[#0f172a] p-1 border-b border-r border-slate-700 text-center text-amber-400 font-medium bg-clip-padding border-r-amber-500/20">OT</th>

                {dateList.map((date, index) => {
                  const { dayName, dayNum, isSunday, isWeekend } = getDayDetails(date);
                  const dateStr = formatDateStr(date);
                  const holidayName = holidays[dateStr];
                  const isHoliday = !!holidayName;
                  const isEndOfMonth = dateList[index + 1] && dateList[index + 1].getDate() === 1;
                  const borderRightClass = isEndOfMonth ? 'border-r-2 border-r-emerald-500/40' : (isSunday ? 'border-r-2 border-r-slate-600/50' : 'border-r border-slate-700/30');
                  const bgClass = isHoliday ? 'bg-rose-500/10' : (isWeekend ? 'bg-slate-800/30' : '');

                  return (
                    <th key={dateStr} onClick={() => handleToggleHoliday(date)} className={`p-1 text-center w-[38px] min-w-[38px] max-w-[38px] relative transition-colors border-b border-slate-700 ${borderRightClass} ${bgClass} ${isEditMode ? 'cursor-pointer hover:bg-white/5' : ''} bg-clip-padding`}>
                      <div className={`font-medium mb-0.5 text-[9px] ${isHoliday ? 'text-rose-300' : 'text-slate-400'}`}>{dayName}</div>
                      <div className={`font-semibold text-xs ${isHoliday ? 'text-rose-400' : isWeekend ? 'text-slate-300' : 'text-slate-200'}`}>{dayNum}</div>
                      {isHoliday && (
                        <div className="mt-1 flex flex-col items-center"><div className="w-1.5 h-1.5 rounded-full bg-rose-500 mb-0.5"></div><div className="text-[7px] font-medium text-rose-300 bg-rose-900/40 px-1 py-0.5 rounded truncate max-w-[30px] leading-none">{holidayName}</div></div>
                      )}
                    </th>
                  );
                })}
              </tr>
            </thead>

            <tbody>
              {employeesToRender.length === 0 ? (
                <tr>
                  <td colSpan={dateList.length + 4} className="p-10 text-center text-slate-500 font-medium border-b border-slate-700">
                    <i className="bi bi-people text-4xl mb-3 block opacity-40"></i>
                    ยังไม่มีข้อมูลพนักงาน หรือวันเริ่มต้นมากกว่าวันสิ้นสุด
                  </td>
                </tr>
              ) : (
                employeesToRender.map((emp) => {
                  const summary = calculateSummary(emp.id);
                  const isViolating = violations.includes(emp.id);

                  return (
                    <tr key={emp.id} className={`hover:bg-slate-800/50 transition-colors group ${isViolating ? 'bg-red-500/5' : ''}`}>
                      <td className="sticky left-0 z-20 w-[230px] min-w-[230px] max-w-[230px] bg-[#1e293b] p-1.5 px-2 text-xs text-slate-200 border-b border-r border-slate-700/50 bg-clip-padding">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2 min-w-0">
                            <input type="checkbox" checked={selectedForExport.includes(emp.id)} onChange={() => handleToggleSelectEmp(emp.id)} className="w-4 h-4 rounded cursor-pointer accent-emerald-500 shrink-0" />
                            
                            <div className="w-7 h-7 rounded-full bg-slate-800 border border-slate-700 flex items-center justify-center text-slate-400 shrink-0 shadow-sm overflow-hidden">
                              {emp.photo_url ? (
                                <img src={emp.photo_url} alt={emp.name} className="w-full h-full object-cover" onError={(e) => { e.currentTarget.src = ''; e.currentTarget.className = 'hidden'; }} />
                              ) : (
                                <i className="bi bi-person-fill text-sm"></i>
                              )}
                            </div>
                            
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1 pb-0.5">
                                <span className="font-semibold text-slate-200 text-xs whitespace-nowrap">{emp.name && emp.name.length > 18 ? emp.name.substring(0, 18) + '...' : emp.name}</span>
                                {isViolating && <i className="bi bi-exclamation-triangle-fill text-red-500 animate-pulse text-[10px] shrink-0"></i>}
                              </div>
                              <div className="font-mono text-slate-400 font-medium text-[9px] tracking-wider mt-0 flex items-center gap-1.5">
                                <span className="shrink-0">{emp.id}</span>
                                {emp.shift_team && <span className={`font-bold tracking-widest shrink-0 ${emp.shift_team === 'A' ? 'text-blue-400' : 'text-purple-400'}`}>S:{emp.shift_team}</span>}
                                {emp.group_team && <span className="font-bold tracking-widest shrink-0 text-emerald-400">{emp.group_team}</span>}
                                {emp.nickname && <span title={emp.nickname} className={`font-sans font-semibold tracking-normal text-[10px] text-amber-300 ${isCapturing ? 'whitespace-nowrap shrink-0' : 'truncate min-w-0'}`}>({emp.nickname})</span>}
                              </div>
                            </div>
                          </div>
                          
                          {isEditMode && (
                            <button onClick={() => handleOpenEditModal(emp)} className="text-slate-500 hover:text-blue-400 hover:bg-blue-500/10 w-6 h-6 rounded-md flex items-center justify-center transition-colors opacity-0 group-hover:opacity-100 shrink-0">
                              <i className="bi bi-pencil-square text-xs"></i>
                            </button>
                          )}
                        </div>
                      </td>

                      <td className="sticky left-[230px] z-20 w-[44px] min-w-[44px] max-w-[44px] bg-[#1e293b] p-1 border-b border-r border-slate-700/50 text-center font-semibold text-emerald-400 text-xs bg-clip-padding">{summary.d || '-'}</td>
                      <td className="sticky left-[274px] z-20 w-[44px] min-w-[44px] max-w-[44px] bg-[#1e293b] p-1 border-b border-r border-slate-700/50 text-center font-semibold text-orange-400 text-xs bg-clip-padding">{summary.n || '-'}</td>
                      <td className="sticky left-[318px] z-20 w-[44px] min-w-[44px] max-w-[44px] bg-[#1e293b] p-1 border-b border-r border-slate-700/50 text-center font-semibold text-amber-400 text-xs border-r-amber-500/20 bg-clip-padding">{summary.ot || '-'}</td>

                      {dateList.map((date, index) => {
                        const dateStr = formatDateStr(date);
                        const isSunday = date.getDay() === 0;
                        const isWeekend = isSunday || date.getDay() === 6;
                        const isHoliday = !!holidays[dateStr];
                        const cell = schedule[`${emp.id}_${dateStr}`];
                        const isEndOfMonth = dateList[index + 1] && dateList[index + 1].getDate() === 1;
                        const borderRightClass = isEndOfMonth ? 'border-r-2 border-r-emerald-500/40' : (isSunday ? 'border-r-2 border-r-slate-600/50' : 'border-r border-slate-700/30');
                        const colBg = isHoliday ? 'bg-rose-500/5' : (isWeekend ? 'bg-slate-800/30' : '');

                        let cellBg = 'border-transparent';
                        let textColor = 'text-slate-300';
                        if (isEditMode) cellBg += ' hover:bg-slate-700/50 border-slate-600/30 border-dashed'; 
                        if (cell?.shift === 'D') { cellBg = 'bg-emerald-500 shadow-sm border-emerald-600'; textColor = 'text-white'; }
                        if (cell?.shift === 'N') { cellBg = 'bg-orange-500 shadow-sm border-orange-600'; textColor = 'text-white'; }
                        if (cell?.shift === 'O') { cellBg = 'bg-slate-600 shadow-sm border-slate-700'; textColor = 'text-white'; }
                        if (cell?.shift === 'NOT') { cellBg = 'bg-purple-600 shadow-sm border-purple-700'; textColor = 'text-white'; }
                        if (cell?.shift === 'PL') { cellBg = 'bg-red-600 shadow-sm border-red-700'; textColor = 'text-white'; }

                        return (
                          <td key={dateStr} className={`p-[2px] w-[38px] min-w-[38px] max-w-[38px] relative border-b border-slate-700/50 ${borderRightClass} ${colBg}`}>
                            <div onMouseDown={() => handleMouseDown(emp.id, dateStr)} onMouseEnter={() => handleMouseEnter(emp.id, dateStr)} className={`w-full h-[32px] rounded flex flex-col items-center justify-center border ${cellBg} relative transition-all ${isEditMode ? 'cursor-pointer' : 'cursor-default'}`}>
                              {cell?.shift ? <span className={`font-semibold text-[11px] ${textColor}`}>{cell.shift}</span> : (isEditMode && <span className="opacity-0 group-hover:opacity-20 text-xs text-slate-400">+</span>)}
                              {cell?.isOT && <div className="absolute top-0 right-0 bg-amber-400 text-amber-900 text-[6px] font-bold px-0.5 rounded-bl-sm shadow-sm">OT</div>}
                              {cell?.is6S && <div className="absolute bottom-0 left-0 bg-blue-500 text-white text-[6px] font-bold px-0.5 rounded-tr-sm shadow-sm">6S</div>}
                            </div>
                          </td>
                        );
                      })}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* หน้าต่าง Pop-up สำหรับแก้ไขข้อมูลและอัปโหลดรูปภาพ */}
      {editingEmp && (
        <div className="fixed inset-0 z-[100] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-[#1e293b] border border-slate-700 rounded-2xl p-6 w-full max-w-md shadow-2xl relative animate-in fade-in zoom-in-95 duration-200">
            
            <div className="flex items-center justify-between mb-6">
              <h3 className="text-lg font-bold text-white flex items-center gap-2">
                <i className="bi bi-person-lines-fill text-blue-400"></i> แก้ไขข้อมูลพนักงาน
              </h3>
              <button onClick={() => setEditingEmp(null)} disabled={isUploading} className="text-slate-400 hover:text-white transition-colors">
                <i className="bi bi-x-lg"></i>
              </button>
            </div>

            <div className="space-y-4">
              <div className="flex flex-col items-center mb-4">
                <div 
                  className="w-24 h-24 rounded-full border-4 border-slate-600 bg-slate-800 overflow-hidden flex items-center justify-center shadow-inner relative group cursor-pointer"
                  onClick={() => fileInputRef.current?.click()}
                >
                  {editForm.photo_preview || editForm.photo_url ? (
                    <img src={editForm.photo_preview || editForm.photo_url} alt="Profile Preview" className="w-full h-full object-cover" onError={(e) => { e.currentTarget.src = ''; e.currentTarget.className = 'hidden'; }} />
                  ) : (
                    <i className="bi bi-person-fill text-5xl text-slate-500"></i>
                  )}
                  <div className="absolute inset-0 bg-black/50 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                    <i className="bi bi-camera-fill text-white text-xl"></i>
                  </div>
                </div>
                <button onClick={() => fileInputRef.current?.click()} className="mt-2 text-xs font-medium text-blue-400 hover:text-blue-300">
                  กดเพื่อเปลี่ยนรูปภาพ
                </button>
                <input type="file" accept="image/*" className="hidden" ref={fileInputRef} onChange={handleFileChange} />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-400 mb-1">รหัสพนักงาน</label>
                <input type="text" value={editForm.emp_id} onChange={e => setEditForm({...editForm, emp_id: e.target.value})} className="w-full bg-[#0f172a] border border-slate-700 text-white text-sm rounded-lg px-3 py-2 outline-none focus:border-blue-500 transition-colors" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-400 mb-1">ชื่อ-สกุล</label>
                <input type="text" value={editForm.name} onChange={e => setEditForm({...editForm, name: e.target.value})} className="w-full bg-[#0f172a] border border-slate-700 text-white text-sm rounded-lg px-3 py-2 outline-none focus:border-blue-500 transition-colors" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-400 mb-1">ชื่อเล่น</label>
                <input type="text" value={editForm.nickname} onChange={e => setEditForm({...editForm, nickname: e.target.value})} placeholder="เช่น แมน" className="w-full bg-[#0f172a] border border-slate-700 text-white text-sm rounded-lg px-3 py-2 outline-none focus:border-blue-500 transition-colors" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-400 mb-1">เบอร์โทรศัพท์</label>
                  <input type="text" value={editForm.phone} onChange={e => setEditForm({...editForm, phone: e.target.value})} placeholder="08x-xxx-xxxx" className="w-full bg-[#0f172a] border border-slate-700 text-white text-sm rounded-lg px-3 py-2 outline-none focus:border-blue-500 transition-colors" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-400 mb-1">ชื่อไลน์ (Line Name)</label>
                  <input type="text" value={editForm.line_name} onChange={e => setEditForm({...editForm, line_name: e.target.value})} placeholder="รองรับทุกตัวอักษร" className="w-full bg-[#0f172a] border border-slate-700 text-white text-sm rounded-lg px-3 py-2 outline-none focus:border-blue-500 transition-colors" />
                </div>
              </div>
            </div>

            <div className="mt-8 flex items-center justify-between pt-4 border-t border-slate-700">
              <button onClick={() => handleDeleteEmployee(editingEmp.id, editingEmp.name)} disabled={isUploading} className="text-red-400 hover:text-red-300 hover:bg-red-500/10 px-3 py-2 rounded-lg text-xs font-medium transition-colors flex items-center gap-1">
                <i className="bi bi-trash"></i> ลบพนักงาน
              </button>
              <div className="flex gap-2">
                <button onClick={() => setEditingEmp(null)} disabled={isUploading} className="px-4 py-2 rounded-lg text-sm font-medium text-slate-300 hover:bg-slate-700 transition-colors disabled:opacity-50">ยกเลิก</button>
                <button onClick={handleSaveEmpDetails} disabled={isUploading} className="px-4 py-2 bg-blue-500 hover:bg-blue-600 text-white rounded-lg text-sm font-medium transition-colors shadow-lg shadow-blue-500/20 disabled:opacity-50 flex items-center gap-2">
                  {isUploading ? <><i className="bi bi-arrow-repeat animate-spin"></i> กำลังอัปโหลด</> : 'บันทึกข้อมูล'}
                </button>
              </div>
            </div>

          </div>
        </div>
      )}

      {/* 🌟 Modal: หน้าต่างสรุป OT ส่ง Line 🌟 */}
      {isOtSummaryModalOpen && (
        <div className="fixed inset-0 z-[200] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          {/* 🟢 1. จำกัดความสูงรวมเป็น 90vh (90% ของหน้าจอ) เพื่อไม่ให้ล้นขอบบน-ล่าง */}
          <div className="bg-[#1e293b] border border-slate-700 rounded-2xl w-full max-w-4xl max-h-[90vh] shadow-2xl flex flex-col md:flex-row overflow-hidden animate-in zoom-in-95 duration-200">
            
            {/* 🟢 2. ฝั่งซ้าย (เลือกวันที่): ล็อคความสูงบนมือถือไว้ที่ 45vh ให้เลื่อนได้เฉพาะกล่องนี้ */}
            <div className="w-full md:w-1/3 bg-[#0f172a] border-b md:border-b-0 md:border-r border-slate-700 p-5 md:p-6 flex flex-col h-[45vh] md:h-auto shrink-0">
              <h3 className="text-lg font-bold text-white mb-2 md:mb-4 flex items-center gap-2 shrink-0">
                <i className="bi bi-calendar-check text-blue-400"></i> เลือกวันที่สรุป OT
              </h3>
              <p className="text-[11px] md:text-xs text-slate-400 mb-3 md:mb-4 leading-relaxed shrink-0">
                เลือกวันที่มีพนักงานทำ OT เพื่อนำไปสรุปเป็นข้อความส่งเข้า Line อัตโนมัติ
              </p>
              {/* กรอบล่างนี้จะเลื่อน (Scroll) ได้เองแบบลื่นๆ */}
              <div className="flex-1 overflow-y-auto custom-scrollbar space-y-2 pr-2">
                {dateList.map((date) => {
                  const dateStr = formatDateStr(date);
                  const isChecked = selectedOtDates.includes(dateStr);
                  const isWeekend = date.getDay() === 0 || date.getDay() === 6;
                  
                  return (
                    <label key={dateStr} className={`flex items-center gap-3 p-3 rounded-xl cursor-pointer transition-colors border ${isChecked ? 'bg-blue-500/20 border-blue-500/50' : 'bg-slate-800/50 border-slate-700 hover:bg-slate-700'}`}>
                      <input 
                        type="checkbox" 
                        checked={isChecked}
                        onChange={() => handleToggleOtDate(dateStr)}
                        className="w-4 h-4 rounded accent-blue-500 bg-slate-700 border-slate-600 shrink-0"
                      />
                      <div className="flex flex-col min-w-0">
                        <span className={`text-sm font-bold ${isChecked ? 'text-blue-400' : 'text-slate-200'}`}>
                          {date.toLocaleString('th-TH', { weekday: 'long' })}ที่ {date.getDate()}
                        </span>
                        <span className={`text-[10px] ${isWeekend ? 'text-rose-400' : 'text-slate-500'}`}>
                          {date.toLocaleString('en-US', { month: 'short', year: 'numeric' })}
                        </span>
                      </div>
                    </label>
                  );
                })}
              </div>
            </div>

            {/* 🟢 3. ฝั่งขวา (Preview): ล็อคความสูงไว้เช่นกัน เพื่อให้เห็นปุ่ม Copy เสมอ */}
            <div className="w-full md:w-2/3 p-5 md:p-6 flex flex-col bg-[#1e293b] h-[45vh] md:h-auto shrink-0">
              <div className="flex justify-between items-center mb-3 md:mb-4 shrink-0">
                <h3 className="text-lg font-bold text-white flex items-center gap-2">
                  <i className="bi bi-file-text text-emerald-400"></i> ตัวอย่างข้อความ
                </h3>
                <button onClick={() => setIsOtSummaryModalOpen(false)} className="text-slate-400 hover:text-white bg-slate-800 hover:bg-slate-700 w-8 h-8 rounded-full flex items-center justify-center transition-colors shrink-0">
                  <i className="bi bi-x-lg"></i>
                </button>
              </div>
              
              <div className="flex-1 bg-[#0f172a] rounded-xl border border-slate-700 p-4 mb-4 min-h-0">
                <textarea 
                  value={otSummaryText}
                  readOnly
                  className="w-full h-full bg-transparent text-slate-300 text-sm outline-none resize-none custom-scrollbar"
                  placeholder="กรุณาเลือกวันที่ด้านซ้าย เพื่อสร้างข้อความสรุป..."
                />
              </div>

              <button 
                onClick={handleCopyOtSummary} 
                disabled={selectedOtDates.length === 0}
                className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-bold py-3 md:py-3.5 rounded-xl shadow-lg shadow-emerald-600/20 active:scale-95 transition-all disabled:opacity-50 disabled:active:scale-100 flex items-center justify-center gap-2 text-[14px] md:text-[15px] shrink-0"
              >
                <i className="bi bi-clipboard-check text-lg"></i> คัดลอกข้อความ
              </button>
            </div>

          </div>
        </div>
      )}

      <style dangerouslySetInnerHTML={{__html: `
        .custom-scrollbar::-webkit-scrollbar { height: 10px; width: 10px; }
        .custom-scrollbar::-webkit-scrollbar-track { background: #0f172a; border-radius: 8px; }
        .custom-scrollbar::-webkit-scrollbar-thumb { background: #334155; border-radius: 8px; border: 2px solid #0f172a; }
        .custom-scrollbar::-webkit-scrollbar-thumb:hover { background: #475569; }
      `}} />
    </div>
  );
}