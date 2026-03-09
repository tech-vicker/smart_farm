// Form submission handler for finances
document.getElementById('transactionForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    
    const formData = new FormData(e.target);
    const data = Object.fromEntries(formData);
    const id = data.id;
    
    let url = '/finances/add';
    
    if (id) {
        url = '/finances/edit';
    }
    
    const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data)
    });
    
    const result = await response.json();
    
    if (result.success) {
        alert(id ? 'Transaction updated successfully!' : 'Transaction added successfully!');
        location.reload();
    } else {
        alert('Error: ' + result.error);
    }
});

// Close modal on escape key
document.addEventListener('keydown', function(event) {
    if (event.key === 'Escape') {
        closeModal();
    }
});

