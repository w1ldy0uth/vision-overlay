[English](README.md) · [Русский](README.ru.md)

# PktMon
![Версия на Crates.io](https://img.shields.io/crates/v/pktmon)

Библиотека PktMon использует одноимённую службу захвата сетевых пакетов, входящую в состав Windows 10 и последующих версий.

Подробнее см. [описание службы PktMon](https://learn.microsoft.com/en-us/windows-server/networking/technologies/pktmon/pktmon) и [документацию библиотеки](https://docs.rs/pktmon/latest/x86_64-pc-windows-msvc/pktmon/).

## Возможности

- Высокоуровневый интерфейс захвата пакетов.
- Фильтры протоколов, портов, IP-адресов и других параметров.

## Требования

- Windows 10 или новее.
- Для обращения к службе PktMon нужны права администратора.

## Установка

```bash
cargo add pktmon
```

## Использование

```rust
use pktmon::{Capture, filter::{PktMonFilter, TransportProtocol}};

fn main() {
    // Создание экземпляра захвата
    let mut capture = Capture::new().unwrap();

    // Фильтр UDP для порта 1234
    capture.add_filter(PktMonFilter {
        name: "UDP Filter".to_string(),
        transport_protocol: Some(TransportProtocol::UDP),
        port: 1234.into(),

        ..PktMonFilter::default()
    }).unwrap();

    // Начало захвата
    capture.start().unwrap();

    // Получение и вывод следующего пакета
    let packet = capture.next_packet().unwrap();
    println!("{:?}", packet.payload);

    // Остановка захвата
    capture.stop().unwrap();

    // Выгрузка драйвера после завершения работы
    capture.unload().unwrap();
}
```

## Лицензия

Проект распространяется по лицензии MIT. Подробности в файле LICENSE.

## Участие в разработке

Предложения и изменения можно отправлять через pull request.
