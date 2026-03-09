// Form submission handler for crops
document.getElementById('cropForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    
    const formData = new FormData(e.target);
    const data = Object.fromEntries(formData);
    const id = data.id;
    
    let url = '/crops/add';
    
    if (id) {
        url = '/crops/edit';
    }
    
    const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data)
    });
    
    const result = await response.json();
    
    if (result.success) {
        alert(id ? 'Crop updated successfully!' : 'Crop added successfully!');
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

