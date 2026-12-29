# Panduan operasional SIGMA untuk pengurus dan PIC

**Lingkup uji** — branch `preview`, Supabase `sigmakr-preview`. Jadwal manual yang disahkan koordinator tetap menjadi acuan sampai ada keputusan rilis.

## Sebelum misa

1. Koordinator memeriksa tanggal, hari, jam WIB, kuota dan petugas setiap misa. Sabtu malam mengikuti tanggal Sabtu. Untuk satu misa, isi jam dan tanggal secara eksplisit.
2. Pilih akun PIC lewat nama pengguna, terutama bila nama panggilannya sama. Tetapkan dua petugas pemeriksa jika memungkinkan. Setelah terbit, perubahan akses PIC dilakukan administrator. Nama PIC pada jadwal lama belum tentu terhubung ke akun.
3. Buka Riwayat Scan, pilih jam di **Pemeriksaan PIC per jam misa**. Cocokkan daftar dengan lembar tugas. Jika kosong, periksa akun PIC, status terbit dan jam. Jangan menggunakan misa lama sebagai pengganti.
4. Untuk Misa Besar, PIC perayaan dapat memeriksa daftar yang menjadi tanggung jawabnya melalui dashboard PIC. Akses pemeriksaan daftar saja tidak memberikan hak menggunakan scanner. Pastikan ada petugas pemindai berwenang.

## Saat pelayanan

- **Latihan mingguan** memakai Presensi Latihan dan input manual. Pilih acara tujuan dan sesi yang benar meski latihan berlangsung jauh sebelumnya. Hadir sekali cukup. Untuk Misa Besar, ikuti jumlah minimum dan sesi wajib. QR latihan hanya untuk sesi Misa Besar aktif. Gunakan manual selama uji kamera ditunda.
- **Tugas** memakai Scan lalu input manual. Periksa nama, acara, nomor misa, waktu sebenarnya dan alasan. Rentang pencatatan dari satu jam sebelum hingga tiga jam sesudah misa. Untuk pengganti pilih petugas asal. Bantuan sukarela tidak mengisi posisi orang lain.
- **Daftar pengganti** dapat ditempel di bawah jam yang dipilih. Gunakan judul seperti `Misa Minggu pagi jam 8` lalu satu pasangan per baris seperti `A (alasan)/B`. Cocokkan tanggal, nama dan perubahan daftar sendiri. Hindari menyertakan rincian pribadi. Hasil hanya tampil di perangkat. Tombol Bersihkan menghapus usulan. Tidak ada koneksi WhatsApp aktif.
- **Jika sinyal putus**, pakai lembar lokal berisi jam, nama dan posisi. Cek riwayat setelah tersambung sebelum mengirim ulang. Jangan menganggap percobaan simpan berhasil tanpa bukti.

## Sesudah misa

1. Periksa antrean **Perlu diperiksa**. MyID berbeda, bantuan, penggantian mendadak atau koreksi terlambat perlu bukti. Minta PIC lain pada jam itu atau administrator menyetujui. Catatan salah dibatalkan dengan alasan. Simpan catatan pengganti pada jam sebenarnya.
2. Periksa tiap posisi. Biarkan **Belum diketahui** bila bukti belum cukup. Pilih izin atau absen terkonfirmasi dengan alasan singkat. PIC tidak memutuskan posisinya sendiri. Penutupan pukul **23.59 WIB** mengikuti tanggal jam misa. Posisi belum jelas menahan penalti. Setelah tutup, minta administrator mencatat koreksi manual dan memeriksanya.
3. K1 berarti pengganti mendadak dengan latihan, K2 tugas dan latihan, K3 tugas, K4 latihan, K5 izin atau posisi dialihkan, K6 absen terkonfirmasi. Kehadiran tugas berasal dari bukti tugas. Latihan, percobaan QR, pergantian dan jadwal saja tidak membuktikan hadir.
4. Cocokkan jumlah hadir, izin, belum diputuskan dan K6 dengan lembar per jam. Ekspor rekap dan riwayat dengan filter yang sama. Riwayat terbatas sesuai akses akun. Rekap menggunakan tanggal pelayanan, riwayat menggunakan waktu pencatatan kehadiran. Simpan ekspor di folder organisasi dengan akses terbatas.

## Siklus bulanan

- Tanggal 10–20 WIB, anggota memilih rentang cuti bulan berikutnya. Jika sudah dijadwalkan atau ada keadaan darurat, hubungi koordinator. Cuti tidak menghapus akun.
- Misa Harian memerlukan jawaban Bisa serta konfirmasi transport dari anggota. Tandai tanggal berhalangan. Pas Libur menunggu verifikasi kalender. PIC mengonfirmasi ulang sehari sebelum tugas secara manual. Laporkan posisi kosong.
- Tinjau calon yang paling lama belum mendapat giliran, jarak tugas dan batas 28 hari. Periksa pengurus, anggota baru dan anggota pensiun. Periksa angkatan input massal sebelum mengandalkan tanggal pembuatan akun. Filter jumlah hadir dan absen adalah bahan percakapan pribadi.
- Setiap bulan tinjau cakupan PIC dan perbedaan rekap. Setiap tiga bulan uji akun, akses lintas jam dan pemulihan. Setiap tahun periksa kalender dan pergantian periode.

## Pemulihan dan serah terima

Jika ada salah tujuan atau angka berbeda, hentikan pencatatan pada jam terdampak, amankan bukti terbaru dan gunakan daftar manual. Catat ID acara, jam, waktu kejadian dan versi aplikasi. Jangan menaruh data anak, token atau alasan kesehatan pada tiket. Administrator menguji pemulihan cadangan di proyek terisolasi, mencocokkan jumlah dan sampel per posisi, lalu meminta persetujuan koordinator sebelum pengalihan. Mengembalikan versi aplikasi tidak membatalkan migrasi database.

Dua penerus perlu berlatih membuat draf, menetapkan PIC, mengoreksi satu anomali, mengekspor rekap dan memulihkan data uji. Catat tanggal, pemeriksa dan hasil setiap latihan. Inventaris organisasi mencakup GitHub, Vercel, Supabase, domain dan penyimpanan arsip. Simpan kunci secara terpisah dan cabut akses pengurus lama setelah serah terima.

## Syarat sebelum rilis

- Cocokkan daftar Januari dengan berkas asli, putuskan identitas yang belum jelas, status pensiun, penanggung jawab dan benturan jam.
- Uji dengan PIC lapangan dua akhir pekan berturut-turut. Cocokkan setiap posisi. Tahan QR sampai kamera diuji.
- Pastikan tugas penutupan terjadwal berjalan, uji pemulihan lengkap termasuk autentikasi dan berkas, dan buat arsip final setelah penutupan periode lama. Simulasi SQL menggunakan transaksi sementara dan tidak menggantikan uji lapangan.
- Perlu persetujuan rilis tersendiri. Jangan mengaktifkan reset atau impor Production lewat panduan ini.
